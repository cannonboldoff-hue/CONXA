"""Run the small model for Conxa. Needs only: pip install onnxruntime tokenizers numpy

  x = ConxaExtractor("model_folder")
  x.run("bhai ek invoice bana de sharma traders ka 45000 ka", {"Create Invoice": ["customer name", "amount", "due date"]})
  -> {'workflow': 'Create Invoice', 'mention': 'invoice bana', 'filled': {'customer name': 'sharma traders', 'amount': '45000'}, 'missing': ['due date']}
"""
import os,re,sys,json
import numpy as np, onnxruntime as ort
from tokenizers import Tokenizer
from .conxa_match import match_workflow,compare_inputs,choose
_M="".join(chr(c) for c in range(sys.maxunicode+1) if __import__("unicodedata").category(chr(c)).startswith("M")); _W=rf"[\w{_M}\u200c\u200d]"
SPLIT=re.compile(rf"(?:https?://[^\s]+|www\.[^\s]+)|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{{2,}}|@[a-z0-9_]+|{_W}+(?:[-_]{_W}+)*|\S",re.I)
class ConxaExtractor:
    def __init__(s,folder,threads=4,file="model.int8.onnx",threshold=None,abstain=None):
        o=ort.SessionOptions(); o.intra_op_num_threads=threads; o.log_severity_level=3
        s.sess=ort.InferenceSession(os.path.join(folder,file),o,providers=["CPUExecutionProvider"])
        s.tk=Tokenizer.from_file(os.path.join(folder,"tokenizer.json")); s.cache={}
        q=os.path.join(folder,"settings.json"); q=json.load(open(q)) if os.path.exists(q) else {}
        s.th=q.get("threshold",.35) if threshold is None else threshold; s.ab=q.get("abstain",1.) if abstain is None else abstain; s.pick=q.get("pick",{}); s.block=q.get("block",False); s.wth=q.get("name_threshold",s.th)
    def _ids(s,w):
        if w not in s.cache:
            if len(s.cache)>50000: s.cache.clear()
            s.cache[w]=s.tk.encode(w,add_special_tokens=False).ids
        return s.cache[w]
    def _build(s,text,labels):
        t=text if text.endswith((".","!","?")) else text+"."
        ms=list(SPLIT.finditer(t)); ids=[]; q=[]; w=[]
        for x in ["(","[P]","entities","("]: ids+=s._ids(x)
        for l in labels: q.append(len(ids)); ids+=s._ids("[E]"); ids+=s._ids(l)
        for x in [")",")","[SEP_TEXT]"]: ids+=s._ids(x)
        for m in ms: w.append(len(ids)); ids+=s._ids(m.group().lower())
        return ids,w,q,ms
    def candidates(s,text,labels,low=.05,ab=None):
        """-> {label: [(confidence,start,end)]} in characters of the prompt"""
        ids,w,q,ms=s._build(text,labels); a=lambda v:np.array([v],dtype=np.int64)
        ix,lg,ok,nl=s.sess.run(None,dict(input_ids=a(ids),attention_mask=a([1]*len(ids)),word_pos=a(w),query_pos=a(q)))
        p=1/(1+np.exp(-np.clip(lg[0],-50,50)))*ok[0]; null=1/(1+np.exp(-np.clip(nl[0],-50,50))); out={}
        for i,l in enumerate(labels):
            out[l]=[]
            if null[i]>(s.ab if ab is None else ab): continue
            for j in np.nonzero(p[i]>=low)[0]:
                b,e=int(ix[0,i,j,0]),int(ix[0,i,j,1])
                if 0<=b<e<=len(ms) and ms[b].start()<len(text): out[l].append((float(p[i,j]),ms[b].start(),min(ms[e-1].end(),len(text))))
        return out
    def extract(s,text,labels,block=None):
        """-> {label: value exactly as typed}; the best span per label, and no two labels share words"""
        return choose(text,s.candidates(text,labels),s.th,block=block,**s.pick)
    def run(s,prompt,workflows):
        m=choose(prompt,s.candidates(prompt,["workflow name"]),s.wth,cue=0,strip=False,grow=0).get("workflow name",""); span=(prompt.find(m),prompt.find(m)+len(m)) if m else None
        name,score,other=match_workflow(m,list(workflows),prompt=prompt)
        r=dict(workflow=name,mention=m,filled={},missing=[])
        if name:
            r.update(compare_inputs(workflows[name],s.extract(prompt,workflows[name],span if s.block else None)))
            if score<.7: r["closest_other"]=other
        return r

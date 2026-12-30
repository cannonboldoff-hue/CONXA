"""Match an extracted workflow mention to the user's saved workflows, then compare inputs with what it needs."""
import re
from functools import lru_cache
from difflib import SequenceMatcher as SM
SYN={}
for k,vs in {"create":"banana bana banao bnao banane make generate prepare raise raised creation generation nikal nikalna nikalo issue new entry",
 "send":"bhejna bhej bhejo bhejne sender dispatch","update":"badalna updation change karke","add":"daalna dalna dalo daal jodna entry register capture",
 "cancel":"radd cancellation","delete":"hatana remove","check":"dekhna","search":"dhundhna find","book":"booking","schedule":"fix scheduling set","download":"dwnload export",
 "apply":"lagana laga","pay":"bharna bhar","approve":"manzoor approval","close":"band closure","track":"tracking","file":"filing","leave":"chutti","renew":"renewal",
 "import":"","export":"","verify":"verification","upload":"","record":"likhna"}.items():
    SYN[k]={k}
    for v in vs.split(): SYN.setdefault(v,set()).add(k)
# Asking for one of these never means a workflow that does something else: "cancel invoice" is not "Create invoice".
NEVER_ANOTHER={"cancel","delete","approve","close"}
STOP=set("the a an of for to in ka ki ke ko karna karne karni kar kr karo kro krna do de dena hai h wala wali wale workflow flow wf run chalao chala please plz me mein se aur and krdo kardo na bhai".split())
JOIN=re.compile(r"\b(check|sign|log|follow|walk|roll|back|set|pick|drop|punch|clock)[ -]?(in|out|up|off)\b")   # "check in" is one word, not "check"
@lru_cache(20000)
def _toks(s): return [t for t in re.findall(r"[a-z0-9]+",JOIN.sub(r"\1\2",s.lower().replace("_"," "))) if t not in STOP]
def toks(s): return list(_toks(s))
@lru_cache(200000)
def _t(a,b):
    if a==b: return 1.0
    if SYN.get(a,{a})&SYN.get(b,{b}): return .9
    r=SM(None,a,b).ratio(); return r if r>=.72 else 0.0
from math import log
SAME=[set(x.split()) for x in ("parcel shipment courier package","bill invoice","chutti leave","pagar salary tankhwah wages payslip","gaadi gadi vehicle car","kiraya rent","dukaan shop","paisa payment paise","naukri job","bijli electricity light","ticket case complaint","mail email","msg message sms text","quote quotation","customer client grahak party","supplier vendor","member membership","visitor guest","table reservation","fees fee","khata account ledger","rate price bhaav kimat","photo image images","licence license","number no","maal stock inventory","godown warehouse","udhaar loan","byaj interest","kaam task","meeting call","demo presentation","remind reminder yaad","notify notification alert")]
for g in SAME:
    for w in g: SYN.setdefault(w,{w}); SYN[w]|={"~"+sorted(g)[0]}
@lru_cache(64)
def _idf_for(names):
    T=[set(toks(n)) for n in names]
    return lru_cache(20000)(lambda w:log((1+len(T))/(.5+sum(any(_t(w,x)>=.9 for x in t) for t in T)))+.15)
def _idf(names): return _idf_for(tuple(names))
def score(mention,name,idf=lambda w:1.0):
    """How well the mention covers the name's telling words, and the other way round. Rare words count more."""
    a,b=toks(mention),toks(name)
    if not a or not b: return 0.0
    wb=[idf(y) for y in b]; hb=[max(_t(x,y) for x in a) for y in b]; rec=sum(h*w for h,w in zip(hb,wb))/sum(wb)
    ha=[max(_t(x,y) for y in b) for x in a]; wa=[idf(b[max(range(len(b)),key=lambda k:_t(x,b[k]))]) if h else 1.0 for x,h in zip(a,ha)]; pre=sum(h*w for h,w in zip(ha,wa))/sum(wa)
    f=2*rec*pre/(rec+pre) if rec+pre else 0
    return .88*f+.12*SM(None," ".join(a)," ".join(b)).ratio()
def by_prompt(prompt,names,idf,need=.62):
    """No usable mention: take the workflow whose telling words (two at least) are nearly all in the prompt."""
    p=toks(prompt); r=[]
    for n in names:
        w=toks(n); hit=[max([_t(x,y) for x in p if _t(x,y)>=.8] or [0]) for y in w]
        r.append((sum(h*idf(y) for h,y in zip(hit,w))/max(1e-6,sum(idf(y) for y in w)) if sum(h>0 for h in hit)>=min(2,len(w)) else 0.0,n))
    r.sort(reverse=True); ok=r[0][0]>=need and (len(r)<2 or r[0][0]-r[1][0]>=.1)
    return (r[0][1] if ok else None),r[0][0],(r[1][1] if len(r)>1 else None)
def other_action(text,name):
    """does the text ask to cancel, delete, approve or close, and the workflow does not?"""
    b=toks(name); return any(SYN.get(x,set())&NEVER_ANOTHER and not any(_t(x,y)>=.9 for y in b) for x in toks(text))
def match_workflow(mention,names,min_score=.42,prompt=None,fallback=True):
    """-> (best name or None, score, runner-up). A weak or tied mention is settled by the words of the whole prompt."""
    idf=_idf(names)
    if not mention: return by_prompt(prompt,names,idf) if fallback and prompt else (None,0.0,None)
    r=sorted(((score(mention,n,idf),n) for n in names),reverse=True)
    if prompt and len(r)>1 and (r[0][0]<.6 or r[0][0]-r[1][0]<.05):
        p=toks(prompt); W={n:toks(n) for n in names}
        cov=lambda n:sum(idf(y)*max([_t(x,y) for x in p if _t(x,y)>=.85] or [0]) for y in W[n])/max(1e-6,sum(idf(y) for y in W[n]))
        r=sorted(((s+.35*cov(n) if s>.15 else s,n) for s,n in r[:8]),reverse=True); r=[(min(s,1.0),n) for s,n in r]
    if fallback and prompt and r[0][0]<.8:      # an unsure mention gives way to a workflow that the prompt spells out
        q=by_prompt(prompt,names,idf)
        if q[0] and (r[0][0]<min_score or q[1]>max(.75,r[0][0])): return q
    return (r[0][1] if r[0][0]>=min_score else None),r[0][0],(r[1][1] if len(r)>1 else None)
WORD=re.compile(r"[^\s,;:!?]+")
def _lw(l): return [t for t in re.findall(r"[a-z0-9]+",l.lower()) if len(t)>1 and t not in ("of","the","to","in","on","for","by")]
def _is(a,ws): a=a.lower().strip("."); return len(a)>1 and any(a==w or (len(w)>3 and SM(None,a,w).ratio()>=.86) for w in ws)
def _near(text,b,ws):
    """is this span introduced by the input's own name, as in "stock 44" or "topic: client demo"?"""
    h=WORD.findall(re.sub(r"[:=\-]+\s*$"," ",text[:b]))[-2:]
    while h and h[-1].lower() in ("is","hai","rakhna","rakho","should","be","ka","ki","ke","no","number","mein","ko"): h.pop()
    return bool(h) and _is(h[-1],ws)
def choose(text,cands,th=.35,cue=.3,strip=True,grow=.4,block=None):
    """Pick one value per input from {input: [(confidence,start,end)]}; no two inputs share words.
    cue: extra confidence when the prompt names the input right before the value; strip: cut the input's own name off the value;
    grow: prefer a longer reading of the same value when it is at least this fraction as likely; block: words already used by the workflow name."""
    L=[]
    for l,v in cands.items():
        ws=_lw(l)
        for p,b,e in v:
            c=cue*_near(text,b,ws) if cue else 0
            if p+c<th or p<.05: continue
            L.append((p+c,b,e,l))
    L.sort(reverse=True); out={}; used=[block] if block else []; free=lambda b,e:not any(b<y and x<e for x,y in used)
    for p,b,e,l in L:
        if l in out or not free(b,e): continue
        if grow:
            for q,x,y,k in L:
                if k==l and x<=b and y>=e and y-x>e-b and q>=grow*p and free(x,y): b,e=x,y
        if strip:
            w=[(m.start()+b,m.end()+b) for m in WORD.finditer(text[b:e])]; ws=_lw(l)
            while len(w)>1 and (_is(text[slice(*w[0])],ws) or text[slice(*w[0])].lower() in ("no","no.","ko","ka","ki")): w.pop(0)
            while len(w)>1 and _is(text[slice(*w[-1])],ws): w.pop()
            if w: b=w[0][0]; e=min(e,w[-1][1]) if len(w)>0 and w[-1][1]<e and text[w[-1][1]:e].strip(" ,;:!?")!="" else e
        out[l]=text[b:e]; used.append((b,e))
    return out
def compare_inputs(expected,found):
    return dict(filled={k:found[k] for k in expected if found.get(k)},missing=[k for k in expected if not found.get(k)])

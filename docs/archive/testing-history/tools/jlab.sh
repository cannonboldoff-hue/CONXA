node studio_driver.mjs 61406 act '[{"js":"fetch(\"/rest/api/3/search/jql?jql=project%3DKAN%20AND%20created%3E%3D-1d%20ORDER%20BY%20created%20DESC&maxResults=30&fields=summary,labels\").then(r=>r.json()).then(j=>j.issues.map(i=>i.key+\" | \"+i.fields.summary+\" | \"+JSON.stringify(i.fields.labels)).join(\"\\n\"))"}]' | python -I -c "
import sys,json
j=json.loads(sys.stdin.read()); print(json.loads(j['res'][0]))"

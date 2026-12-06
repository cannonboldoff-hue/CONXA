exports.noval=ex=>{ex.forEach(s=>{if(s.validation)s.validation={assertions:[]}});return ex};
exports.nodestr=ex=>{ex.forEach(s=>{if(s.validation)s.validation={assertions:[]};if(s.destructive)s.destructive=false});return ex};

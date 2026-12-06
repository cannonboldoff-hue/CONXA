import sys
from pathlib import Path
R="C:/Users/kiran/Desktop/Conxa"
sys.path[:0]=[R+"/conxa-builder/python", R+"/packages/conxa-core"]
from conxa_compile.video.prepare import prepare_video
from conxa_compile.video.signals import write_cache
session = Path(sys.argv[1])
prepared = prepare_video(session, blur_all="--blur" in sys.argv)
write_cache(session, prepared.fingerprint, {"segments": [], "duration_s": prepared.duration_ms / 1000})
print("cached", prepared.fingerprint)

"""Builds the demo videos: a title card, then the trimmed recording, per chapter; then the full tour."""
import json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
CHAPTERS = [
    ("1-build", "AgentCreator-Demo-1-Build-a-flow.mp4"),
    ("2-organise", "AgentCreator-Demo-2-Organise-and-templates.mp4"),
    ("3-deploy", "AgentCreator-Demo-3-Deploy-and-share.mp4"),
    ("4-knowledge", "AgentCreator-Demo-4-Knowledge-and-tools.mp4"),
    ("5-monitor", "AgentCreator-Demo-5-Monitor-and-evaluate.mp4"),
    ("6-team", "AgentCreator-Demo-6-Team-and-admin.mp4"),
]
ENCODE = ["-c:v", "libx264", "-preset", "medium", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart"]
CARD_SECONDS = 4


def run(args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)


def card_clip(png, out):
    run(["-loop", "1", "-t", str(CARD_SECONDS), "-i", png, "-vf",
         f"fps=30,scale=1440:900,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.5,fade=t=out:st={CARD_SECONDS - 0.5}:d=0.5", *ENCODE, out])


def chapter_video(slug, name):
    meta = json.load(open(os.path.join(HERE, "meta", f"{slug}.json")))
    offset = max(0, meta["offsetMs"] / 1000)
    card = os.path.join(HERE, "cards", f"{slug}.png")
    out = os.path.join(OUT, name)
    run(["-loop", "1", "-t", str(CARD_SECONDS), "-i", card, "-ss", f"{offset:.2f}", "-i", meta["video"], "-filter_complex",
         f"[0:v]fps=30,scale=1440:900,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.5,fade=t=out:st={CARD_SECONDS - 0.5}:d=0.5[a];"
         "[1:v]fps=30,scale=1440:900,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.4[b];[a][b]concat=n=2:v=1[v]",
         "-map", "[v]", *ENCODE, out])
    return out


def duration(path):
    value = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True).stdout.strip()
    return float(value)


def main(only=None):
    files = []
    for slug, name in CHAPTERS:
        if only and slug not in only:
            files.append(os.path.join(OUT, name))
            continue
        files.append(chapter_video(slug, name))
        print(f"{name}: {duration(files[-1]):.1f}s")
    intro, outro = os.path.join(OUT, "_intro.mp4"), os.path.join(OUT, "_outro.mp4")
    card_clip(os.path.join(HERE, "cards", "intro.png"), intro)
    card_clip(os.path.join(HERE, "cards", "outro.png"), outro)
    listing = os.path.join(OUT, "_list.txt")
    with open(listing, "w") as handle:
        for path in [intro, *files, outro]:
            handle.write(f"file '{path}'\n")
    full = os.path.join(OUT, "AgentCreator-Demo-Full-Tour.mp4")
    run(["-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", "-movflags", "+faststart", full])
    print(f"Full tour: {duration(full):.1f}s")
    for path in (intro, outro, listing):
        os.remove(path)


if __name__ == "__main__":
    main(set(sys.argv[1:]) or None)

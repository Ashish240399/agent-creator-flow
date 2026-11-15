# Re-recording the demo

These scripts recorded the videos and screenshots in `docs/demo`. They drive the live app with Playwright, add the
caption bar and cursor, and save clean screenshots with the positions of the controls each step points at.

Use a throwaway account: the scripts empty its workspace before each chapter.

```bash
cd docs/demo/recording
export DEMO_EMAIL=rehearsal@example.com DEMO_PASSWORD='...'   # an existing throwaway account, for rehearsals
node ch3.mjs                                                  # rehearse one chapter without recording
node record-all.mjs --email=new-account@example.com           # final take: chapter 1 signs up this new account
node titlecards.mjs && python3 compose.py                     # title cards, then the chapter and full-tour MP4s
python3 guide.py && python3 finish.py                          # the usage guide PDF, README and preview image
```

Outputs land in `out/`; copy them up to `docs/demo`. Needs Node with Playwright, ffmpeg, Python with Pillow and
reportlab, and the Carlito and DejaVu fonts.

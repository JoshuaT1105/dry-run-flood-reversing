"""
Puts the demo video together: recorded frames, spoken lines and captions.
  python cut.py script.json frames_folder voice_folder out.mp4 [--draft]
script.json: {"rate": 60, "parts": [{"shot": "flood", "from": 0, "to": 16, "lines": [{"at": 0.8, "say": "...", "show": "..."}]}]}
"say" is what the voice reads, "show" the caption if it should be spelled differently. A line with "until" and no "say" is only shown.
Captions sit in the bar under the picture, so they never cover the app.
"""
import json, os, subprocess, sys, wave

script, frames, voice, out = sys.argv[1:5]
draft = '--draft' in sys.argv
J = json.load(open(script))
rate, W, H = J['rate'], 2560, 1440
stamp = lambda t: f'{int(t // 3600)}:{int(t // 60) % 60:02d}:{t % 60:05.2f}'

clock, inputs, sounds, captions, chain = 0.0, [], [], [], []
for i, p in enumerate(J['parts']):
    folder = os.path.join(frames, p['shot'])
    have = len([f for f in os.listdir(folder) if f.endswith('.jpg')])
    own = p.get('rate', rate)  # frames recorded for each second
    a, b = round(p.get('from', 0) * own), min(round(p['to'] * own), have)
    if b < round(p['to'] * own):
        print(f"{p['shot']}: {have} frames recorded, {round(p['to'] * own)} wanted; the last one is held")
    secs = p['to'] - p.get('from', 0)
    inputs += ['-framerate', str(own), '-start_number', str(a), '-t', f'{(b - a) / own:.3f}', '-i', os.path.join(folder, '%05d.jpg')]
    chain.append(f'[{i}:v]fps={rate},scale={W}:-2,pad={W}:{H}:0:0:0x13252A,setsar=1,tpad=stop_mode=clone:stop_duration={max(0, secs - (b - a) / own):.3f},trim=duration={secs:.3f},setpts=PTS-STARTPTS[v{i}]')
    last = 0.0
    for l in p.get('lines', []):
        if 'until' in l:  # a note without a voice
            captions.append((clock + l['at'], clock + l['until'], l['show']))
            continue
        wav = os.path.join(voice, l['id'] + '.wav')
        with wave.open(wav) as w:
            n = w.getnframes() / w.getframerate()
        if l['at'] < last:
            print(f"OVERLAP: {l['id']} starts at {l['at']} but the line before it ends at {last:.2f}")
        last = l['at'] + n
        if last > secs + 0.05:
            print(f"TOO LONG: {l['id']} ends {last - secs:.2f} s after its shot")
        sounds.append((clock + l['at'], wav))
        # Long lines are shown in pieces, each for a share of the time that matches its length.
        bits = l.get('show', l['say']).split('|')
        total, at = sum(map(len, bits)), clock + l['at']
        for k, q in enumerate(bits):
            d = n * len(q) / total
            captions.append((at, at + d + (max(0.35, min(1.2, secs - last)) if k == len(bits) - 1 else 0), q.strip()))
            at += d
    clock += secs

# A caption never stays on screen into the next one: two at once would not fit in the bar.
captions = [(a, min(b, captions[i + 1][0]) if i + 1 < len(captions) else b, q) for i, (a, b, q) in enumerate(captions)]
ass = os.path.splitext(out)[0] + '.ass'
with open(ass, 'w') as f:
    f.write(f"""[Script Info]
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: c,Overpass,80,&H00FFFFFF,&H00000000,&H00000000,0,1,0,0,2,54,54,27

[Events]
Format: Layer, Start, End, Style, Text
""")
    for a, b, q in captions:
        f.write(f'Dialogue: 0,{stamp(a)},{stamp(b)},c,{q}\n')

n = len(J['parts'])
graph = ';'.join(chain) + ';' + ''.join(f'[v{i}]' for i in range(n)) + f"concat=n={n}:v=1:a=0[cat];[cat]ass={ass}:fontsdir={os.environ.get('FONTS', '.')}[v]"
for k, (at, wav) in enumerate(sounds):
    inputs += ['-i', wav]
    graph += f';[{n + k}:a]aresample=48000,adelay={int(at * 1000)}:all=1[a{k}]'
graph += ';' + ''.join(f'[a{k}]' for k in range(len(sounds))) + f'amix=inputs={len(sounds)}:normalize=0,apad,atrim=duration={clock:.3f},loudnorm=I=-16:TP=-1.5:LRA=9,pan=stereo|c0=c0|c1=c0[a]'
cmd = ['ffmpeg', '-y', '-v', 'error', *inputs, '-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast' if draft else 'slow', '-crf', '26' if draft else '17',
       '-pix_fmt', 'yuv420p', '-r', str(rate), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]
subprocess.run(cmd, check=True)
print(f'{out}: {clock:.1f} s')

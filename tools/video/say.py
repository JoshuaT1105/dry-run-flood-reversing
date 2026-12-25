"""
Speaks the lines of the demo video with Kokoro, an open text-to-speech model (Apache 2.0).
  python say.py script.json model_folder lexicon.txt out_folder [--voice 3] [--speed 1.0]
Needs sherpa-onnx and the kokoro-multi-lang-v1_0 model from its release page. The lexicon is the model's own
lexicon-us-en.txt with the lines of lexicon-extra.txt in front, so that place names are said properly.
A line is spoken again only if its words have changed.
"""
import hashlib, json, os, sys, wave
import numpy as np
import sherpa_onnx

script, D, lexicon, out = sys.argv[1:5]
arg = lambda k, d: sys.argv[sys.argv.index('--' + k) + 1] if '--' + k in sys.argv else d
voice, speed = int(arg('voice', '3')), float(arg('speed', '1.0'))
os.makedirs(out, exist_ok=True)
tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
    kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(model=f'{D}/model.onnx', voices=f'{D}/voices.bin', tokens=f'{D}/tokens.txt', data_dir=f'{D}/espeak-ng-data', lexicon=lexicon, lang='en-us'), num_threads=2)))
for p in json.load(open(script))['parts']:
    for l in p.get('lines', []):
        if 'say' not in l:
            continue
        f, mark = f"{out}/{l['id']}.wav", hashlib.sha1(f"{l['say']}{voice}{speed}".encode()).hexdigest()
        if not (os.path.exists(f) and os.path.exists(f + '.key') and open(f + '.key').read() == mark):
            a = tts.generate(l['say'], sid=voice, speed=speed)
            x = np.array(a.samples)
            loud = np.flatnonzero(np.abs(x) > 0.004)  # trim the silence at both ends
            x = x[max(0, loud[0] - 600):loud[-1] + 1800]
            with wave.open(f, 'wb') as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(a.sample_rate)
                w.writeframes((np.clip(x, -1, 1) * 32767).astype('<i2').tobytes())
            open(f + '.key', 'w').write(mark)
        with wave.open(f) as w:
            print(f"{p['shot']:8} {l['id']:12} at {l['at']:5.1f}  {w.getnframes() / w.getframerate():5.2f} s  {l['say'][:70]}")

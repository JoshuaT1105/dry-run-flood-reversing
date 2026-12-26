"""
Speaks the lines of the demo video with Pocket TTS (Kyutai, CC BY 4.0) in a stock voice of Supertonic 3 (Supertone).
  python say.py script.json pocket_folder supertonic_folder whisper_folder out_folder [line ids]
Needs sherpa-onnx, numpy, soundfile and ffmpeg, and three models from the sherpa-onnx release pages:
sherpa-onnx-pocket-tts-2026-01-26, sherpa-onnx-supertonic-3-tts-int8-2026-05-11 and sherpa-onnx-whisper-small.en.
Each sentence is spoken until the speech recognizer hears the right words, then the line is made lower and slower.
Pocket TTS swallows the first sound, so every sentence starts with a spare word that is cut off at the pause after it.
"""
import json, os, re, subprocess, sys
import numpy as np
import sherpa_onnx as s
import soundfile as sf

script, P, U, W, out = sys.argv[1:6]
only = sys.argv[6:]
LOW, PAUSE = 0.95, 0.42
SAMPLE = 'So I walked down to the river this morning, and honestly, I did not expect to see it that high. The water had come right up to the footbridge. You could hear it before you could see it.'
os.makedirs(out, exist_ok=True)
load = lambda **k: s.OfflineTts(s.OfflineTtsConfig(model=s.OfflineTtsModelConfig(num_threads=2, **k)))
pocket = load(pocket=s.OfflineTtsPocketModelConfig(
    lm_flow=f'{P}/lm_flow.onnx', lm_main=f'{P}/lm_main.onnx', encoder=f'{P}/encoder.onnx', decoder=f'{P}/decoder.onnx',
    text_conditioner=f'{P}/text_conditioner.onnx', vocab_json=f'{P}/vocab.json', token_scores_json=f'{P}/token_scores.json'))
stock = load(supertonic=s.OfflineTtsSupertonicModelConfig(
    duration_predictor=f'{U}/duration_predictor.int8.onnx', text_encoder=f'{U}/text_encoder.int8.onnx', vector_estimator=f'{U}/vector_estimator.int8.onnx',
    vocoder=f'{U}/vocoder.int8.onnx', tts_json=f'{U}/tts.json', unicode_indexer=f'{U}/unicode_indexer.bin', voice_style=f'{U}/voice.bin'))
ears = s.OfflineRecognizer.from_whisper(encoder=f'{W}/small.en-encoder.int8.onnx', decoder=f'{W}/small.en-decoder.int8.onnx', tokens=f'{W}/small.en-tokens.txt', num_threads=2, language='en', task='transcribe')

g = s.GenerationConfig()
g.sid, g.num_steps, g.extra = 9, 16, {'lang': 'en'}  # the tenth voice, a soft-spoken man
a = stock.generate(SAMPLE, g)
sample, sample_rate = np.array(a.samples, np.float32), a.sample_rate

ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = '_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()


def count(n):
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + (' ' + ONES[n % 10] if n % 10 else '')
    if n < 1000: return ONES[n // 100] + ' hundred' + (' ' + count(n % 100) if n % 100 else '')
    if n < 10**6: return count(n // 1000) + ' thousand' + (' ' + count(n % 1000) if n % 1000 else '')
    return count(n // 10**6) + ' million'


def words(t):  # the recognizer writes figures, the script writes words
    t = t.lower().replace('kilometres', 'kilometers').replace(' km', ' kilometers').replace('30th', 'thirtieth').replace('-', ' ').replace('on 30 july', 'on the thirtieth of july').replace('8.5', 'eight and a half')
    t = re.sub(r'(?<=\d),(?=\d)', '', t)
    t = re.sub(r'\$(\d+)( thousand| million)?', r'\1\2 dollars', t).replace('%', ' percent')
    t = re.sub(r'\b20(1\d)\b', lambda m: 'twenty ' + count(int(m[1])), t)
    t = re.sub(r'(\d+)\.(\d)', lambda m: count(int(m[1])) + ' point ' + ONES[int(m[2])], t)
    t = re.sub(r'\d+', lambda m: count(int(m[0])), t)
    return ['ellicott' if w in ('elicot', 'ellicot', 'elicott') else w for w in re.sub(r"[^a-z' ]", ' ', t).split()]


def hear(x, rate):
    q = ears.create_stream()
    q.accept_waveform(rate, np.concatenate([np.zeros(int(rate * 0.3), np.float32), x]))
    ears.decode_stream(q)
    return q.result.text


def cut(x, rate):  # drop the spare word: the longest quiet stretch in the first 1.8 seconds follows it
    h = rate // 100
    e = np.array([np.sqrt(np.mean(x[i:i + h]**2)) for i in range(0, min(len(x), int(rate * 1.8)) - h, h)])
    quiet, best, start = list(e < max(0.006, 0.06 * e.max())) + [False], (0, 0), None
    for i, v in enumerate(quiet):
        if v and start is None: start = i
        if not v and start is not None:
            if start > 12 and i - start > best[1] - best[0]: best = (start, i)
            start = None
    if best[1] - best[0] < 9: return None
    y, f = x[max(best[0] * h, best[1] * h - rate // 20):].copy(), rate // 125
    y[:f] *= np.linspace(0, 1, f)
    return y


def speak(sentence):
    for k in range(20):
        g = s.GenerationConfig()
        g.reference_audio, g.reference_sample_rate, g.num_steps = sample, sample_rate, 8
        g.extra = {'temperature': '0.55', 'max_reference_audio_len': '14', 'seed': str(k)}
        a = pocket.generate(('Okay. ' if k % 3 else 'Alright. ') + sentence, g)
        x = np.array(a.samples, np.float32)
        loud = np.flatnonzero(np.abs(x) > 0.004)
        x = cut(x[max(0, loud[0] - 300):loud[-1] + 1200], a.sample_rate)
        if x is not None and words(hear(x, a.sample_rate)) == words(sentence):
            return x, a.sample_rate
    sys.exit(f'No clear take of: {sentence}')


for p in json.load(open(script))['parts']:
    for l in p['lines']:
        if 'say' not in l or (only and l['id'] not in only):
            continue
        bits = re.split(r'(?<=[.?]) ', l['say'])
        if bits[0] == 'Dry Run.':  # too short to say alone
            bits = [' '.join(bits)]
        parts = []
        for b in bits:
            x, rate = speak(b)
            parts += [x, np.zeros(int(rate * PAUSE), np.float32)]
        f = f"{out}/{l['id']}.wav"
        sf.write(f + '.raw.wav', np.concatenate(parts[:-1]), rate)
        tone = f'asetrate={int(rate * LOW)},aresample=48000,highpass=f=65,equalizer=f=135:t=q:w=0.9:g=2.5,equalizer=f=6500:t=q:w=1.2:g=-1.5,acompressor=threshold=-22dB:ratio=2.5:attack=8:release=160'
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', f + '.raw.wav', '-af', tone, '-ac', '1', '-c:a', 'pcm_s16le', f], check=True)
        os.remove(f + '.raw.wav')
        print(f"{p['shot']:8} {l['id']:12} at {l['at']:5.1f}  {sf.info(f).duration:5.2f} s  {l['say'][:70]}", flush=True)

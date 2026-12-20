"""Render the isolated, English QA walkthrough and separate listing crops.
Run after capture-shopify-review.js. Requires Pillow, imageio-ffmpeg and Segoe UI.
Nothing here publishes or modifies the existing review submission.
"""
from pathlib import Path
import json
import os
import subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from imageio_ffmpeg import get_ffmpeg_exe, count_frames_and_secs

ROOT = Path(__file__).resolve().parents[1]
CAP = ROOT / '.tmp/connector-launch/capture'
OUT = ROOT / 'docs/shopify-review'
OUT.mkdir(exist_ok=True)
fonts = Path(os.environ['WINDIR']) / 'Fonts'
def font(size, bold=False):
    return ImageFont.truetype(str(fonts / ('segoeuib.ttf' if bold else 'segoeui.ttf')), size)

def wrap(draw, phrase, face, width):
    lines = ['']
    for word in phrase.split():
        test = (lines[-1] + ' ' + word).strip()
        if draw.textlength(test, font=face) > width:
            lines.append(word)
        else:
            lines[-1] = test
    return lines

def card(image, patch, x, y, radius):
    w, h = patch.size
    mask = Image.new('L', (w,h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0,0,w-1,h-1),radius,fill=255)
    shadow = Image.new('L', image.size, 0)
    shadow.paste(mask, (x,y+15))
    image.paste((6,36,32), (0,0,*image.size), shadow.filter(ImageFilter.GaussianBlur(22)).point(lambda a:a//6))
    image.paste(patch, (x,y), mask)

def listing(name, area, eyebrow, title, description, background, out):
    canvas = Image.new('RGB',(1600,900),background)
    draw = ImageDraw.Draw(canvas)
    image = Image.open(CAP / ('panel-'+name+'.png')).convert('RGB')
    if area:
        assert 0 <= area[0] < area[1] <= image.height
        image = image.crop((0,area[0],image.width,area[1]))
    ratio = min(991 / image.width, 772 / image.height)
    image = image.resize((round(image.width*ratio),round(image.height*ratio)),Image.Resampling.LANCZOS)
    card(canvas,image, 1055-image.width//2,450-image.height//2,21)
    ink='#10382f'
    draw.rounded_rectangle((63,68,121,126),radius=16,fill=ink)
    draw.text((92,96),'G',font=font(33,True),fill='#ccf498',anchor='mm')
    draw.text((139,96),'Guixin Connector',font=font(27,True),fill=ink,anchor='lm')
    draw.text((64,246),eyebrow.upper(),font=font(20,True),fill='#2D6652')
    lines=wrap(draw,title,font(57,True),460)
    for i,line in enumerate(lines):
        draw.text((61,298+i*68),line,font=font(57,True),fill=ink)
    y=334+len(lines)*68
    for i,line in enumerate(wrap(draw,description,font(27),428)):
        draw.text((65,y+i*39),line,font=font(27),fill='#284d43')
    assert y+i*39 < 755
    draw.text((65,805),'Sample workspace',font=font(20),fill='#355e53')
    canvas.save(OUT / out,optimize=True)

# Separate feature image, not a copy of the tutorial or a listing screenshot.
def feature():
    canvas = Image.new('RGB', (1600,900), '#10382f')
    draw = ImageDraw.Draw(canvas)
    draw.text((800,116),'Guixin Connector',font=font(34,True),fill='#ccf498',anchor='mm')
    draw.text((800,268),'From product to article',font=font(94,True),fill='white',anchor='mm')
    draw.text((800,382),'Start a blog draft with product details from your catalog.',
              font=font(39),fill='#e3f4ed',anchor='mm')
    actions = Image.open(CAP/'catalog-actions.png').convert('RGB')
    assert 820 <= actions.width <= 1180 and 150 <= actions.height <= 220
    card(canvas,actions,800-actions.width//2,592-actions.height//2,32)
    draw.text((800,791),'Sample workspace',font=font(22),fill='#c7ded7',anchor='mm')
    canvas.save(OUT/'feature.png',optimize=True)

feature()
listing('product',(88,564),'Product draft','Start with your product facts',
        'Add a photo and a description. Keep pricing and publishing decisions in your store.',
        '#e0f1e6','01-product.png')
listing('search',(564,1033),'Search preview','See your search copy as you edit',
        'Fill the search fields from your draft, then adjust the wording for your customers.',
        '#e2eff6','02-search.png')
listing('blog',(0,534),'Blog editor','Turn product notes into an article',
        'Choose a blog, add tags and edit the article before sending an unpublished draft.',
        '#f6efdc','03-article.png')
listing('landing',(0,690),'Landing pages','Plan a page before it goes live',
        'Prepare the brand, page copy and button destination in a private draft.',
        '#e4eef1','04-page.png')
listing('mobile',(72,844),'Mobile workspace','Edit on a smaller screen',
        'Switch between product drafts, articles and landing pages using the same workspace.',
        '#e5f1e4','05-mobile.png')

steps=json.loads((CAP/'steps.json').read_text(encoding='utf-8'))
assert len(steps)==13
ffmpeg=get_ffmpeg_exe()
out=OUT/'review-walkthrough-en.mp4'
def timestamp(seconds):
    minutes, seconds = divmod(seconds, 60)
    return f'00:{minutes:02d}:{seconds:02d}.000'

frames=[]
cues = ['WEBVTT', '']
elapsed = 0
for i,step in enumerate(steps):
    scene=Image.new('RGB',(1600,900),'#102f2b')
    draw=ImageDraw.Draw(scene)
    shot=Image.open(CAP/step['filename']).convert('RGB')
    assert shot.size==(1280,720)
    scene.paste(shot,(160,0))
    b=step['bounds']
    if b and b['width']<880:
        x,y=b['x']+160,b['y']
        draw.rounded_rectangle((x-6,y-6,x+b['width']+6,y+b['height']+6),12,outline='#008465',width=3)
    draw.text((62,754),str(i+1).zfill(2)+'  /  13',font=font(20,True),fill='#c7ef9b')
    draw.text((194,741),step['title'],font=font(34,True),fill='white')
    draw.text((1538,751),'QA WALKTHROUGH   /   SIMULATED STORE',font=font(19,True),fill='#b6d9d0',anchor='ra')
    lines=wrap(draw,step['caption'],font(26),1300)
    assert len(lines)<=2
    for row,line in enumerate(lines):
        draw.text((195,794+row*37),line,font=font(26),fill='#edfff9')
    draw.rectangle((0,894,round(1600*(i+1)/len(steps)),899),fill='#ccf498')
    scene.save(CAP/f'step-{i:02d}.png')
    end = elapsed + step['duration']
    cues.extend([f'{timestamp(elapsed)} --> {timestamp(end)}',step['title'],step['caption'],''])
    elapsed = end
    frames.extend([f"file 'step-{i:02d}.png'",f"duration {step['duration']}"])
(OUT/'review-walkthrough-en.vtt').write_text('\n'.join(cues),encoding='utf-8')
# The concat demuxer needs a closing timestamp. Some ffmpeg builds hold
# the repeated final image for a second full interval, so cap output frames.
fps = 12
frames.append(f"file 'step-{len(steps)-1:02d}.png'")
(CAP/'qa.txt').write_text('\n'.join(frames)+'\n',encoding='ascii')
subprocess.run([ffmpeg,'-loglevel','error','-y','-f','concat','-safe','1','-i','qa.txt',
                '-vf',f'fps={fps}','-frames:v',str(elapsed*fps),'-c:v','libx264','-threads','3','-preset','fast','-crf','16',
                '-pix_fmt','yuv420p','-movflags','+faststart','-an',str(out)],cwd=CAP,check=True)
subprocess.run([ffmpeg,'-loglevel','error','-xerror','-i',str(out),'-f','null','-'],check=True)
frame_count, seconds = count_frames_and_secs(str(out))
if frame_count != elapsed*fps or abs(seconds-elapsed) > 1/fps:
    raise RuntimeError(f'Video and captions disagree: {frame_count} frames, {seconds}s vs {elapsed}s')
print('Validated',out.name, out.stat().st_size, 'bytes, duration',seconds,'seconds')

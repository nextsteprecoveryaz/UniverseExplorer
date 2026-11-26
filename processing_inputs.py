"""Explicit full-resolution display inputs. Scientific originals remain untouched."""
import hashlib
import io
import re
from pathlib import Path
from typing import Literal
import numpy as np
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from PIL import Image,ImageOps,PngImagePlugin
from pydantic import BaseModel,Field,ConfigDict
import science

router=APIRouter(prefix='/api/images',tags=['Processing inputs'])

class Colors(BaseModel):
    model_config=ConfigDict(extra='forbid')
    red:float=Field(default=0,ge=-1,le=1,allow_inf_nan=False)
    yellow:float=Field(default=0,ge=-1,le=1,allow_inf_nan=False)
    green:float=Field(default=0,ge=-1,le=1,allow_inf_nan=False)
    blue:float=Field(default=0,ge=-1,le=1,allow_inf_nan=False)

class InputChoice(BaseModel):
    source:str=Field(default='original',pattern=r'^(original|local|[0-9a-f]{32})$')
    stretch:Literal['asinh','linear','log']='asinh'
    colors:Colors=Field(default_factory=Colors)

class Organization(BaseModel):
    favorite:bool|None=None
    tags:list[str]|None=Field(default=None,max_length=30)

def variants(m):
    rows=[{'id':'original','label':'Original','width':m['width'],'height':m['height'],'url':m['preview_url']}]
    if m.get('ai'):
        value=m['ai'];size=value.get('output_size',[0,0]);rows.append({'id':'local','label':'CPU enhancement','width':size[0],'height':size[1],'url':value['url']})
    for kind in ('local_history','cloud_history'):
        for value in m.get(kind,[]):
            size=value.get('output_size',[0,0]);rows.append({'id':value['variant'],'label':value.get('model') or value.get('provider','Saved version'),'width':size[0],'height':size[1],'url':value['url'],'created_at':value.get('created_at')})
    return rows

def source_image(image_id,choice):
    m=science.metadata(image_id);source=choice.source
    if source=='original':
        name=m.get('original_file','')
        if not name or Path(name).name!=name:raise ValueError('The full-resolution original is unavailable. Import it again.')
        path=science.IMAGES/name
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest()!=m['sha256']:raise ValueError('The original is missing or its checksum changed. Import it again.')
        if m['scientific']:
            array=np.load(science.IMAGES/(image_id+'.npy'),allow_pickle=False)
            im=Image.fromarray(np.flipud(science.stretch_array(array,choice.stretch))).convert('RGB')
        else:
            with Image.open(path) as raw:im=ImageOps.exif_transpose(raw).convert('RGBA' if 'A' in raw.getbands() else 'RGB')
    else:
        if source=='local' and m.get('ai'):path=science.IMAGES/(image_id+'-ai.png')
        else:
            kind=next((kind for key,kind in [('local_history','gpu'),('cloud_history','cloud')] if any(v.get('variant')==source for v in m.get(key,[]))),None)
            if not kind:raise HTTPException(404,'Saved image version not found.')
            path=science.IMAGES/f'{image_id}-{kind}-{source}.png'
        row=next(v for v in variants(m) if v['id']==source)
        if row['width']*row['height']>25_000_000:raise ValueError('Processing inputs are limited to 25 million pixels. Choose a smaller saved version or the original.')
        with Image.open(path) as raw:im=raw.convert('RGBA' if 'A' in raw.getbands() else 'RGB')
    if im.width*im.height>25_000_000:raise ValueError('Processing inputs are limited to 25 million pixels.')
    return m,im

def render_choice(image_id,choice):
    m,im=source_image(image_id,choice);c=choice.colors
    gains=[(1+c.red)*(1+c.yellow),(1+c.green)*(1+c.yellow),1+c.blue]
    if any(g!=1 for g in gains):
        channels=list(im.split())
        for i,gain in enumerate(gains):channels[i]=channels[i].point([min(255,int(v*gain+.5)) for v in range(256)])
        im=Image.merge(im.mode,channels)
    provenance={'kind':'full-resolution-display-copy','parent_image_id':image_id,'original_sha256':m['sha256'],
                'input_source':choice.source,'input_size':list(im.size),'stretch':choice.stretch if m['scientific'] else None,
                'colors':c.model_dump(),'scientific_evidence':False,'ai_enhanced':choice.source!='original' or bool(m.get('extra',{}).get('ai_enhanced')),
                'source':m.get('source'),'center':m.get('center'),'extra':m.get('extra',{})}
    import json
    info=PngImagePlugin.PngInfo();info.add_text('Provenance',json.dumps(provenance))
    output=io.BytesIO();im.save(output,format='PNG',pnginfo=info)
    return m,output.getvalue(),provenance

@router.get('/{image_id}/processing-inputs')
def inputs(image_id:str):return {'rows':variants(science.metadata(image_id))}

@router.get('/{image_id}/display-native')
def native_display(image_id:str,stretch:Literal['asinh','linear','log']='asinh'):
    _,content,_=render_choice(image_id,InputChoice(stretch=stretch));return Response(content,media_type='image/png')

@router.post('/{image_id}/processing-copy')
def processing_copy(image_id:str,choice:InputChoice):
    m,content,provenance=render_choice(image_id,choice)
    copy=science.import_image(content,Path(m['name']).stem+'-processing-copy.png','Derived display of '+m['name'],provenance)
    if m.get('center'):copy=science.update_metadata(copy['id'],lambda value:value.update(center=m['center']))
    return copy

@router.patch('/{image_id}/organization')
def organize(image_id:str,body:Organization):
    def change(value):
        if body.favorite is not None:value['favorite']=body.favorite
        if body.tags is not None:value['tags']=list(dict.fromkeys(t.strip()[:60] for t in body.tags if t.strip()))
    return science.update_metadata(image_id,change)

def library(page=1,page_size=24,q='',favorite=False,tag='',sort='newest'):
    rows=[];all_tags=set()
    paths=sorted(science.IMAGES.glob('*.json'),key=lambda p:p.stat().st_mtime,reverse=True)
    for p in paths:
        if not re.fullmatch(r'[0-9a-f]{32}',p.stem):continue
        try:m=science.metadata(p.stem)
        except (ValueError,OSError):continue
        all_tags.update(m.get('tags',[]))
        if favorite and not m.get('favorite'):continue
        if tag and tag not in m.get('tags',[]):continue
        if q.casefold() not in ' '.join([m.get('name',''),m.get('source',''),*m.get('tags',[])]).casefold():continue
        rows.append(m)
    if sort=='name':rows.sort(key=lambda m:m.get('name','').casefold())
    total=len(rows);pages=max(1,(total+page_size-1)//page_size);page=min(page,pages)
    return {'rows':rows[(page-1)*page_size:page*page_size],'total':total,'page':page,'page_size':page_size,'pages':pages,'tags':sorted(all_tags),'limit':page_size}

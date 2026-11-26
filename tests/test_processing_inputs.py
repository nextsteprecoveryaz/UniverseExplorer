import io
import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import pytest
from PIL import Image
from astropy.io import fits
import science
import processing_inputs as inputs
import gpu_resources

@pytest.fixture(autouse=True)
def isolated(tmp_path,monkeypatch):
    directory=tmp_path/'images';directory.mkdir();monkeypatch.setattr(science,'IMAGES',directory)

def raster():
    output=io.BytesIO();Image.new('RGBA',(1701,24),(40,90,120,160)).save(output,format='PNG')
    return science.import_image(output.getvalue(),'original.png')

def test_fits_adjusted_copy_preserves_native_dimensions_and_original_bytes():
    arr=np.arange(40*1801,dtype=np.float32).reshape(40,1801);output=io.BytesIO();fits.PrimaryHDU(arr).writeto(output)
    original=science.import_image(output.getvalue(),'field.fits');assert original['preview_width']==1600
    choice=inputs.InputChoice(stretch='linear',colors={'red':.5,'yellow':.2})
    _,content,provenance=inputs.render_choice(original['id'],choice)
    with Image.open(io.BytesIO(content)) as image:
        assert image.size==(1801,40)
        expected=np.clip(np.floor(np.flipud(science.stretch_array(arr,'linear')).astype(float)*1.8+.5),0,255).astype('uint8')
        np.testing.assert_array_equal(np.asarray(image)[:,:,0],expected)
    copy=inputs.processing_copy(original['id'],choice)
    assert copy['width']==1801 and not copy['scientific']
    assert copy['extra']['parent_image_id']==original['id'] and provenance['scientific_evidence'] is False
    assert (science.IMAGES/original['original_file']).read_bytes()==output.getvalue()

def test_specific_saved_version_and_original_are_not_confused():
    original=raster();variant=uuid.uuid4().hex
    Image.new('RGB',(30,20),'red').save(science.IMAGES/f'{original["id"]}-cloud-{variant}.png')
    science.update_metadata(original['id'],lambda value:value.update(cloud_history=[{'variant':variant,'url':'/saved','output_size':[30,20],'model':'Saved'}]))
    _,image=inputs.source_image(original['id'],inputs.InputChoice(source=variant));assert image.size==(30,20)
    _,image=inputs.source_image(original['id'],inputs.InputChoice());assert image.size==(1701,24) and image.getpixel((0,0))[3]==160
    with pytest.raises(Exception):inputs.source_image(original['id'],inputs.InputChoice(source='a'*32))

def test_pagination_search_tags_and_favorites_reach_older_records():
    source=raster()
    for number in range(105):
        m={**source,'id':uuid.uuid4().hex,'name':f'Object {number:03}','favorite':number==0,'tags':['galaxy'] if number%2==0 else []};science.save_metadata(m)
    first=inputs.library(page_size=24);assert first['total']==106 and first['pages']==5
    last=inputs.library(page=5,page_size=24);assert len(last['rows'])==10
    assert inputs.library(q='Object 000')['rows'][0]['name']=='Object 000'
    assert inputs.library(favorite=True)['total']==1
    assert inputs.library(tag='galaxy')['total']==53

def test_concurrent_providers_preserve_every_history_update_and_backup():
    original=raster();image_id=original['id']
    def append(number):
        key='local_history' if number%2 else 'cloud_history'
        science.update_metadata(image_id,lambda value:value.setdefault(key,[]).append({'variant':str(number)}))
    with ThreadPoolExecutor(max_workers=8) as executor:list(executor.map(append,range(60)))
    result=science.metadata(image_id)
    assert len(result['local_history'])==30 and len(result['cloud_history'])==30
    before=science.meta_path(image_id).read_bytes()
    with pytest.raises(ValueError):science.save_metadata({**result,'invalid':float('nan')})
    assert science.meta_path(image_id).read_bytes()==before
    assert science.meta_path(image_id).with_suffix('.json.bak').is_file()

def test_gpu_queue_serializes_different_features_and_cancels_waiter():
    entered=threading.Event();release=threading.Event();second=threading.Event();cancel=threading.Event();errors=[]
    def first():
        with gpu_resources.reserve('trellis','one'):entered.set();release.wait(3)
    def next_job():
        try:
            with gpu_resources.reserve('upscale','two',cancel.is_set,second.set):errors.append('overlap')
        except InterruptedError:errors.append('cancelled')
    one=threading.Thread(target=first);two=threading.Thread(target=next_job)
    one.start();assert entered.wait(2);two.start();assert second.wait(2)
    assert gpu_resources.status()['owner']['id']=='one';cancel.set();two.join(2);release.set();one.join(2)
    assert errors==['cancelled'] and gpu_resources.status()=={'busy':False,'owner':None,'waiting':[]}

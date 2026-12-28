"""Decode all native masks independently, checking orientation and placement."""
import io
import subprocess
import sys
import zipfile
from PIL import Image

for model, width, pitch in [('Prusa SL1',1440,0.04725), ('Prusa SL1S SPEED',1620,0.05)]:
    code = """
import {sliceResin,resinPlan,verifyResin} from './resin.mjs'
import {unzipSync,zipSync} from 'fflate'
import assert from 'node:assert/strict'
import {part} from './model.mjs'
const parts=[{...part('Box'),x:10,y:5,w:10,d:20,h:1}]
const job={
project:{version:1,bed:process.argv[2],parts},
settings:{step:.05,normal:2.6,bottom:25,fade:4,trees:false}}
const {bytes,report}=await sliceResin(process.argv[1],job)
assert.equal(report.islands.count,0)
assert.equal(report.islands.blank,0)
const files=unzipSync(bytes)
files['plate00004.png'][45]^=1
assert.throws(()=>verifyResin(zipSync(files),resinPlan(job)),/Damaged PNG/)
process.stdout.write(bytes)
"""
    data=subprocess.check_output(['node','--input-type=module','-e',code,sys.argv[1],model])
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        assert archive.testzip() is None
        for i in range(20):
            layer=Image.open(io.BytesIO(archive.read(f'plate{i:05d}.png')))
            assert layer.size==(width,2560) and layer.mode=='L'
            left,top,right,bottom=layer.getbbox()
            assert abs((1280-(top+bottom)/2)*pitch-10)<.1
            assert abs(((left+right)/2-width/2)*pitch-5)<.1
            if i==19:
                assert abs((right-left)*pitch-20)<.15
                assert abs((bottom-top)*pitch-10)<.15
        print(model,'20 masks decoded and checked')

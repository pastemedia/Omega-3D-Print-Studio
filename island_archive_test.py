"""Cross-check a known island in both native outputs. Synthetic, never print."""
from io import BytesIO
from zipfile import ZipFile
from PIL import Image
import subprocess
import sys

code = """
import {sliceResin,resinPlan,verifyResin} from './resin.mjs'
import {unzipSync,zipSync} from 'fflate'
import assert from 'node:assert/strict'
import {part} from './model.mjs'
import {combine} from './boolean.mjs'
import init from 'manifold-3d'
const k=await init();k.setup()
const parts=[combine(k,{...part('Box'),x:-15,w:8,d:8,h:2},{...part('Box'),x:10,y:5,w:4,d:4,h:1,z:1},'add')]
const job={project:{version:1,bed:process.argv[2],parts},settings:{step:.05,normal:2.5,bottom:30,fade:5,trees:false}}
const {bytes,report}=await sliceResin(process.argv[1],job)
const reversed=zipSync(Object.fromEntries(Object.entries(unzipSync(bytes)).reverse()))
assert.deepEqual(verifyResin(reversed,resinPlan(job)),report)
assert.equal(report.islands.count,1)
const [row]=report.islands.rows
assert.equal(row.layer,21)
process.stdout.write(JSON.stringify(row)+'\\n')
process.stdout.write(bytes)
"""
import json
for model,pitch in [('Prusa SL1',0.04725), ('Prusa SL1S SPEED',0.05)]:
    output=subprocess.check_output(['node','--input-type=module','-e',code,sys.argv[1],model])
    header,archive=output.split(b'\n',1)
    row=json.loads(header)
    with ZipFile(BytesIO(archive)) as z:
        # Positive bed X occupies the upper half of this rotated LCD.
        for layer in (20,21,22):
            image=Image.open(BytesIO(z.read(f'plate{layer-1:05d}.png')))
            upper=image.crop((0,0,image.width,1280))
            count=sum(upper.histogram()[128:])
            if layer==20:
                assert count==0
            elif layer==21:
                assert count==row['pixels']
                assert abs(row['area']-count*pitch**2)<1e-7
                col=round(row['y']/pitch+image.width/2-.5)
                y=round(1280-row['x']/pitch-.5)
                assert upper.getpixel((col,y))>=128
            else:
                assert count>0
    print(model,row)

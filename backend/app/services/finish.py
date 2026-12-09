"""Create finished images from gallery assets."""
from uuid import uuid4

from PIL import Image, ImageDraw, ImageColor

from fastapi import HTTPException

from .. import linked_persistence
from ..db import Record, serialize
from ..service import get

def finish(session_factory, data_dir, mark_edited, id, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        a=get(s,id,'asset'); im=Image.open(data_dir/'assets'/a.body['path']).convert('RGBA')
        side=min(im.size)/body.zoom; left=(im.width-side)*body.x; top=(im.height-side)*body.y
        im=im.crop((int(left),int(top),int(left+side),int(top+side))).resize((body.size,body.size),Image.Resampling.LANCZOS)
        if body.circular:
            mask=Image.new('L',im.size); ImageDraw.Draw(mask).ellipse((0,0,body.size-1,body.size-1),fill=255)
            from PIL import ImageChops
            im.putalpha(ImageChops.multiply(im.getchannel('A'),mask))
        if body.frame_width:
            try: color=ImageColor.getrgb(body.frame_color)
            except ValueError: raise ValueError('Invalid frame color')
            draw=ImageDraw.Draw(im); w=min(body.frame_width,body.size//4)
            if body.circular: draw.ellipse((w//2,w//2,body.size-1-w//2,body.size-1-w//2),outline=color,width=w)
            else: draw.rectangle((0,0,body.size-1,body.size-1),outline=color,width=w)
        if body.frame_id:
            frame=get(s,body.frame_id,'asset')
            allowed = frame.project_id == a.project_id
            if not allowed:
                try:
                    project = get(s, a.project_id, 'project')
                    if linked_persistence._state(project) is not None:
                        allowed = body.frame_id in linked_persistence.read(s, a.project_id).resolved.references
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            if not allowed or frame.body['role']!='frame': raise ValueError('Choose a frame from this project')
            im=Image.alpha_composite(im,Image.open(data_dir/'assets'/frame.body['path']).convert('RGBA').resize(im.size))
        aid=uuid4().hex; path=aid+'.'+body.format; im.save(data_dir/'assets'/path)
        mark_edited(s, a.project_id)
        r=Record(id=aid,kind='asset',project_id=a.project_id,body={'role':'finished','path':path,'name':a.body['name']+' token','source_id':id,'finish':body.model_dump(),'image_tag_ids':list(a.body.get('image_tag_ids', []))}); s.add(r);s.flush();return serialize(r)

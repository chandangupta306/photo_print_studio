import {layoutPassportRows} from './passport-layout.js';
import {shareCanvas} from './pwa.js';

const V='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const M='https://storage.googleapis.com/mediapipe-models/';
const $=id=>document.getElementById(id), say=t=>$('msg').textContent=t;
const cv=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
const W=826,H=1062,PREVIEW_W=413,PREVIEW_H=531,PAGE_W=4960,PAGE_H=7016,DPI=600;
const customers=[];
let ai,activeCustomerId=null,nextCustomerId=1,borderColor='#000000',borderWidth=6,resetGeneration=0;
const defaultSettings={background:'#ffffff',copies:6,hd:true,sha:35,bri:0,con:0,zoom:100,mx:0,my:0};
const mmToPx=mm=>mm*DPI/25.4;
const borderPixels=()=>borderWidth*DPI/100;
const updateBorderValue=()=>{$('borderValue').value=`${borderPixels()}px / ${(borderPixels()*25.4/DPI).toFixed(2)}mm`};
const activeCustomer=()=>customers.find(customer=>customer.id===activeCustomerId)||null;
function createCustomer(){return {id:nextCustomerId++,...defaultSettings,photo:null,face:null,cut:null,mask:null,enhanced:null,cutout:null,printPhoto:null,openJob:0,cropJob:0}}

function loadAI(){
  return ai ||= (async()=>{
    const {FilesetResolver,FaceDetector,ImageSegmenter}=await import(V+'/vision_bundle.mjs');
    const fs=await FilesetResolver.forVisionTasks(V+'/wasm');
    return {
      det:await FaceDetector.createFromOptions(fs,{baseOptions:{modelAssetPath:M+'face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite'},runningMode:'IMAGE'}),
      seg:await ImageSegmenter.createFromOptions(fs,{baseOptions:{modelAssetPath:M+'image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'},runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false})
    };
  })().catch(e=>{ai=null;throw e});
}

async function makeCrop(bitmap,faceBox,settings,segmenter){
  const head=faceBox.height*1.45,ch=head/.68/(settings.zoom/100),cw=ch*W/H;
  const x=faceBox.originX+faceBox.width/2-cw/2-settings.mx/100*cw;
  const y=faceBox.originY-faceBox.height*.45-ch*.1-settings.my/100*ch;
  const cut=cv(W,H),g=cut.getContext('2d');
  g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
  g.drawImage(bitmap,x,y,cw,ch,0,0,W,H);
  const small=cv(PREVIEW_W,PREVIEW_H),sg=small.getContext('2d');
  sg.imageSmoothingEnabled=true;sg.imageSmoothingQuality='high';sg.drawImage(cut,0,0,PREVIEW_W,PREVIEW_H);
  const inside=g.getImageData(0,0,W,H).data,res=segmenter.segment(small);
  let mask;
  try{
    const bg=res.confidenceMasks[0],alpha=bg.getAsFloat32Array();
    const soft=cv(bg.width,bg.height),softData=new ImageData(bg.width,bg.height);
    for(let i=0;i<alpha.length;i++){
      const t=Math.min(1,Math.max(0,(1-alpha[i]-.25)/.5));
      softData.data[i*4+3]=255*t*t*(3-2*t);
    }
    soft.getContext('2d').putImageData(softData,0,0);
    mask=cv(W,H);
    const mg=mask.getContext('2d');
    mg.imageSmoothingEnabled=true;mg.imageSmoothingQuality='high';mg.filter='blur(1px)';mg.drawImage(soft,0,0,W,H);mg.filter='none';
    const maskData=mg.getImageData(0,0,W,H);
    for(let i=3;i<inside.length;i+=4){
      const value=maskData.data[i]*inside[i]/255;
      if(value<180)maskData.data[i]=0;
      else if(value>220)maskData.data[i]=255;
      else{
        const t=(value-180)/40;
        maskData.data[i]=Math.round(255*t*t*(3-2*t));
      }
    }
    mg.putImageData(maskData,0,0);
  }finally{res.close()}
  return {cut,mask};
}

async function open(file,target=activeCustomer()){
  if(!file||!/image\/(jpeg|png|webp)/.test(file.type))return say('Use a JPG, PNG or WEBP image.');
  if(!target){
    target=createCustomer();customers.push(target);activeCustomerId=target.id;
    renderCustomerTabs();syncCustomerControls(target);
  }
  const generation=resetGeneration,token=++target.openJob;
  target.cropJob++;say(`Finding the face for Customer ${customers.indexOf(target)+1}…`);
  let bitmap=null;
  try{
    bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
    if(generation!==resetGeneration||token!==target.openJob||!customers.includes(target)){bitmap.close();return}
    const k=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
    const small=cv(Math.round(bitmap.width*k),Math.round(bitmap.height*k)),ctx=small.getContext('2d');
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,small.width,small.height);
    const {det,seg}=await loadAI();
    if(generation!==resetGeneration||token!==target.openJob||!customers.includes(target)){bitmap.close();return}
    const found=det.detect(small).detections.map(item=>item.boundingBox).sort((a,b)=>b.width-a.width)[0];
    const sx=bitmap.width/small.width,sy=bitmap.height/small.height;
    const faceBox=found
      ?{originX:found.originX*sx,originY:found.originY*sy,width:found.width*sx,height:found.height*sy}
      :{originX:bitmap.width*.3,originY:bitmap.height*.22,width:bitmap.width*.4,height:bitmap.height*.34};
    const result=await makeCrop(bitmap,faceBox,{...target,zoom:100,mx:0,my:0},seg);
    if(generation!==resetGeneration||token!==target.openJob||!customers.includes(target)){bitmap.close();return}
    if(target.photo)target.photo.close();
    target.photo=bitmap;target.face=faceBox;target.zoom=100;target.mx=0;target.my=0;
    target.cut=result.cut;target.mask=result.mask;
    if(activeCustomerId===target.id)syncCustomerControls(target);
    renderCustomerTabs();enhance(target);
    if(activeCustomerId===target.id)say(found?'Ready to print. Adjust this customer’s photo controls as needed.':'No face found. Adjust the crop with the sliders.');
  }catch(error){
    if(bitmap&&bitmap!==target.photo)bitmap.close();
    console.error(error);
    if(generation===resetGeneration&&token===target.openJob&&activeCustomerId===target.id){
      say('Could not process the photo. Connect to the internet once so the AI files can download, then retry.');
    }
  }
}

async function crop(target=activeCustomer()){
  if(!target?.photo||!target.face)return;
  const generation=resetGeneration,token=++target.cropJob,bitmap=target.photo;
  try{
    const {seg}=await loadAI();
    if(generation!==resetGeneration||token!==target.cropJob||bitmap!==target.photo)return;
    const result=await makeCrop(bitmap,target.face,target,seg);
    if(generation!==resetGeneration||token!==target.cropJob||bitmap!==target.photo)return;
    target.cut=result.cut;target.mask=result.mask;enhance(target);
    if(activeCustomerId===target.id)say(`Customer ${customers.indexOf(target)+1} crop updated.`);
  }catch(error){
    console.error(error);
    if(generation===resetGeneration&&token===target.cropJob&&activeCustomerId===target.id)say(`Could not update this crop: ${error.message}`);
  }
}

function enhance(customer){
  if(!customer?.cut||!customer.mask)return;
  const img=customer.cut.getContext('2d').getImageData(0,0,W,H),p=img.data,src=p.slice();
  const mk=customer.mask.getContext('2d').getImageData(0,0,W,H).data;
  const auto=customer.hd;
  let luma=0,n=0;
  if(auto)for(let i=0;i<p.length;i+=4)if(mk[i+3]>200){luma+=src[i]*.3+src[i+1]*.59+src[i+2]*.11;n++}
  const exposure=auto&&n?Math.max(0,Math.min(14,(128-luma/n)*.18)):0;
  const bri=customer.bri,con=1+customer.con/100,sha=customer.sha/100;
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
    const i=(y*W+x)*4, out=[0,0,0];
    const light=src[i]*.3+src[i+1]*.59+src[i+2]*.11;
    for(let c=0;c<3;c++){
      let s=0;for(let j=-1;j<2;j++)for(let k=-1;k<2;k++)s+=src[i+c+(j*W+k)*4];
      const v=src[i+c], diff=v-s/9;
      const grain=auto&&Math.abs(diff)<9?diff*.25:diff;
      const u=v+grain*sha;
      const lift=auto?exposure*Math.max(0,(145-light)/145):0;
      out[c]=(u+bri+lift-128)*con+128;
    }
    for(let c=0;c<3;c++)p[i+c]=Math.max(0,Math.min(255,out[c]));
  }
  customer.enhanced=cv(W,H);customer.enhanced.getContext('2d').putImageData(img,0,0);
  customer.cutout=cv(W,H);
  const cutout=customer.cutout.getContext('2d');
  cutout.drawImage(customer.enhanced,0,0);cutout.globalCompositeOperation='destination-in';cutout.drawImage(customer.mask,0,0);
  composeCustomerPhoto(customer);
  render();
}

function composeCustomerPhoto(customer){
  if(!customer.cutout)return;
  customer.printPhoto=cv(W,H);
  const ctx=customer.printPhoto.getContext('2d');
  ctx.fillStyle=customer.background;ctx.fillRect(0,0,W,H);ctx.drawImage(customer.cutout,0,0);
}
function render(){
  const customer=activeCustomer();
  const single=$('single'),g=single.getContext('2d');
  g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
  g.fillStyle=customer?.background||'#fff';g.fillRect(0,0,W,H);
  if(customer?.cutout)g.drawImage(customer.cutout,0,0);
  const sheet=$('sheet'),s=sheet.getContext('2d');
  s.imageSmoothingEnabled=true;s.imageSmoothingQuality='high';
  s.fillStyle='#fff';s.fillRect(0,0,PAGE_W,PAGE_H);
  const preset=+$('lay').value,baseW=preset===6?Math.round(mmToPx(32)):826,baseH=preset===6?Math.round(mmToPx(41.1)):1062;
  const gap=mmToPx(+$('gap').value);
  const top=Math.round(mmToPx(+$('top').value));
  const thickness=Math.min(borderPixels(),Math.floor(Math.min(baseW,baseH)/2));
  const rows=layoutPassportRows(customers.filter(person=>person.printPhoto),{
    pageWidth:PAGE_W,photoWidth:baseW,photoHeight:baseH,gap,top
  });
  for(const row of rows){
    const rowThickness=Math.min(thickness,Math.floor(Math.min(row.width,row.height)/2));
    for(let i=0;i<row.copies;i++){
      const x=row.x+i*(row.width+gap);
      s.drawImage(row.customer.printPhoto,x,row.y,row.width,row.height);
      if(rowThickness>0){
        s.fillStyle=borderColor;
        s.fillRect(x,row.y,row.width,rowThickness);
        s.fillRect(x,row.y+row.height-rowThickness,row.width,rowThickness);
        s.fillRect(x,row.y+rowThickness,rowThickness,row.height-rowThickness*2);
        s.fillRect(x+row.width-rowThickness,row.y+rowThickness,rowThickness,row.height-rowThickness*2);
      }
    }
  }
  ready(customers.some(person=>!!person.cutout));
}

// Writes 600 DPI into the PNG so print software uses its intended physical size.
async function save(canvas,name){
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
  const b=new Uint8Array(await blob.arrayBuffer());
  const c=new Uint8Array(21),v=new DataView(c.buffer);
  v.setUint32(0,9);c.set([112,72,89,115],4);v.setUint32(8,Math.round(DPI/0.0254));v.setUint32(12,Math.round(DPI/0.0254));c[16]=1;
  let crc=~0;for(const x of c.subarray(4,17)){crc^=x;for(let k=0;k<8;k++)crc=crc>>>1^(0xEDB88320&-(crc&1))}
  v.setUint32(17,~crc>>>0);
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([b.subarray(0,33),c,b.subarray(33)],{type:'image/png'}));
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
const ready=on=>['bp','ba','bs','sharePassport'].forEach(i=>$(i).disabled=!on);

function renderCustomerTabs(){
 const tabs=$('customerTabs');tabs.replaceChildren();
 customers.forEach((customer,index)=>{
   const item=document.createElement('div');item.className='customer-entry';
   const tab=document.createElement('button');tab.type='button';tab.className='customer-tab';
   tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(customer.id===activeCustomerId));
   tab.textContent=`Customer ${index+1}${customer.photo?'':' · No photo'}`;
   tab.onclick=()=>{activeCustomerId=customer.id;syncCustomerControls(customer);renderCustomerTabs();render();say(customer.cutout?`Customer ${index+1} selected · ${customer.copies} copies.`:`Customer ${index+1} selected. Choose their photo.`)};
   const remove=document.createElement('button');remove.type='button';remove.className='customer-remove';
   remove.setAttribute('aria-label',`Remove Customer ${index+1}`);remove.title=`Remove Customer ${index+1}`;remove.textContent='×';
   remove.onclick=()=>removeCustomer(customer);
   item.append(tab,remove);tabs.append(item);
 });
 const customer=activeCustomer(),index=customer?customers.indexOf(customer):-1;
 $('activeCustomerLabel').textContent=index<0?'No customer selected':`Editing Customer ${index+1}`;
 const active=activeCustomer();
 $('addCustomer').disabled=customers.length>=5&&(!active||!!active.photo);
}
function syncCustomerControls(customer=activeCustomer()){
 const settings=customer||defaultSettings;
 $('color').value=settings.background;$('zoom').value=settings.zoom;$('mx').value=settings.mx;$('my').value=settings.my;
 $('hd').checked=settings.hd;$('hdStatus').textContent=settings.hd?'Auto HD Enhance: ON':'Auto HD Enhance: OFF';
 $('sha').value=settings.sha;$('bri').value=settings.bri;$('con').value=settings.con;
 $('copies').value=settings.copies;$('copiesValue').value=settings.copies;
 document.querySelectorAll('.sw').forEach(button=>button.classList.toggle('on',button.dataset.color===settings.background));
}
function pick(hex){
 const customer=activeCustomer();
 if(customer){customer.background=hex;composeCustomerPhoto(customer)}else defaultSettings.background=hex;
 $('color').value=hex;document.querySelectorAll('.sw').forEach(button=>button.classList.toggle('on',button.dataset.color===hex));
 render();
}
function removeCustomer(customer){
 const index=customers.indexOf(customer);if(index<0)return;
 customer.openJob++;customer.cropJob++;
 if(customer.photo)customer.photo.close();
 customers.splice(index,1);
 if(activeCustomerId===customer.id)activeCustomerId=customers[Math.min(index,customers.length-1)]?.id??null;
 syncCustomerControls();renderCustomerTabs();render();say(`Customer removed. ${customers.length} customer${customers.length===1?'':'s'} remain.`);
}
function addAnotherCustomer(){
 let customer=activeCustomer();
 if(customer&&!customer.photo){$('file').click();return}
 if(customers.length>=5){say('You can add up to 5 customers to one sheet.');return}
 customer=createCustomer();customers.push(customer);activeCustomerId=customer.id;
 syncCustomerControls(customer);renderCustomerTabs();render();say(`Customer ${customers.length} added. Choose their photo.`);
 $('file').click();
}
for(const [name,hex] of [['White','#ffffff'],['Light blue','#87ceeb'],['Royal blue','#1e40af'],['Red','#dc2626'],['Light grey','#e5e7eb']]){
 const button=document.createElement('button');button.className='sw';button.title=button.ariaLabel=name;
 button.dataset.color=hex;button.style.background=hex;button.onclick=()=>pick(hex);$('sws').append(button);
}
$('file').onchange=event=>{open(event.target.files[0],activeCustomer());event.target.value=''};
$('capturePhoto').addEventListener('click',()=>$('cameraFile').click());
$('cameraFile').addEventListener('change',event=>{open(event.target.files[0],activeCustomer());event.target.value=''});
$('addCustomer').onclick=addAnotherCustomer;
$('drop').addEventListener('dragover',event=>{event.preventDefault();$('drop').classList.add('over')});
$('drop').addEventListener('dragleave',()=>$('drop').classList.remove('over'));
$('drop').addEventListener('drop',event=>{event.preventDefault();$('drop').classList.remove('over');open(event.dataTransfer.files[0],activeCustomer())});
$('color').oninput=event=>pick(event.target.value);
for(const [id,key] of [['zoom','zoom'],['mx','mx'],['my','my']]){
 $(id).oninput=()=>{
   const customer=activeCustomer(),value=+$(id).value;
   if(customer){customer[key]=value;crop(customer)}else defaultSettings[key]=value;
 };
}
for(const [id,key] of [['bri','bri'],['con','con'],['sha','sha']]){
 $(id).oninput=()=>{
   const customer=activeCustomer(),value=+$(id).value;
   if(customer){customer[key]=value;if(customer.cut)enhance(customer)}else defaultSettings[key]=value;
 };
}
$('hd').onchange=()=>{
 const customer=activeCustomer(),value=$('hd').checked;
 $('hdStatus').textContent=value?'Auto HD Enhance: ON':'Auto HD Enhance: OFF';
 if(customer){customer.hd=value;if(customer.cut)enhance(customer)}else defaultSettings.hd=value;
};
$('magic').onclick=()=>{
 const customer=activeCustomer(),settings=customer||defaultSettings;
 settings.hd=true;settings.sha=45;settings.bri=0;settings.con=5;syncCustomerControls(customer);
 if(customer?.cut)enhance(customer);
};
$('copies').oninput=()=>{
 const value=+$('copies').value,customer=activeCustomer();
 $('copiesValue').value=value;
 if(customer)customer.copies=value;else defaultSettings.copies=value;
 renderCustomerTabs();render();
};
$('lay').onchange=render;
$('top').oninput=()=>{$('topValue').value=$('top').value;render()};
$('gap').oninput=()=>{$('gapValue').value=$('gap').value;render()};
function setBorderWidth(width){$('borderWidth').value=Math.max(0,Math.min(25,width));$('borderWidth').dispatchEvent(new Event('input'))}
$('borderWidth').oninput=()=>{borderWidth=+$('borderWidth').value;updateBorderValue();render()};
$('borderColor').oninput=event=>{borderColor=event.target.value;render()};
$('borderDown').onclick=()=>setBorderWidth(borderWidth-1);
$('borderUp').onclick=()=>setBorderWidth(borderWidth+1);
document.querySelectorAll('.borderPreset').forEach(button=>button.onclick=()=>setBorderWidth(+button.dataset.width));
updateBorderValue();
$('up').onclick=()=>{$('top').value=Math.max(0,+$('top').value-5);$('top').dispatchEvent(new Event('input'))};
$('down').onclick=()=>{$('top').value=Math.min(250,+$('top').value+5);$('top').dispatchEvent(new Event('input'))};
$('resetTop').onclick=()=>{$('top').value=3;$('top').dispatchEvent(new Event('input'))};
$('ba').onclick=()=>save($('sheet'),'passport_photos_A4.png');
$('sharePassport').addEventListener('click',()=>shareCanvas($('sheet'),'passport_photos_A4.png',$('msg')));
$('bs').onclick=()=>save($('single'),'passport_photo.png');
$('bp').onclick=async()=>{const image=$('print');image.src=$('sheet').toDataURL();await image.decode();window.print()};

function resetPassport(){
 resetGeneration++;
 customers.forEach(customer=>{customer.openJob++;customer.cropJob++;if(customer.photo)customer.photo.close()});
 customers.splice(0);activeCustomerId=null;nextCustomerId=1;
 Object.assign(defaultSettings,{background:'#ffffff',copies:6,hd:true,sha:35,bri:0,con:0,zoom:100,mx:0,my:0});
 $('file').value='';$('cameraFile').value='';$('hd').checked=true;$('lay').value='6';
 $('top').value=3;$('topValue').value=3;$('gap').value=1;$('gapValue').value=1;
 $('borderWidth').value=6;$('borderColor').value='#000000';borderWidth=6;borderColor='#000000';updateBorderValue();
 $('color').value='#ffffff';$('print').removeAttribute('src');
 syncCustomerControls();renderCustomerTabs();render();
 say('Ready for the next customer. Choose a photo to start.');
}
window.addEventListener('customer-reset',resetPassport);
$('resetCustomer').addEventListener('click',()=>window.dispatchEvent(new Event('customer-reset')));

if('serviceWorker' in navigator){
  navigator.serviceWorker.register('./service-worker.js',{scope:'./'}).catch(error=>{$('net').textContent='Offline mode unavailable';console.error('Service worker registration failed:',error)});
  navigator.serviceWorker.ready.then(()=>$('net').textContent='Ready to work offline');
}else $('net').textContent='Offline mode needs https or localhost';
loadAI().catch(()=>{});

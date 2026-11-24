import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { viewState,roomEye,engineeringGroups,overviewFrame } from './state.mjs';
import { daylightAt } from './daylight.mjs';

const $=id=>document.getElementById(id);
const container=$('viewport'),status=$('status');
let renderer,dirty=true,rafId=null;
function markDirty(){dirty=true;scheduleRender();}
function scheduleRender(){if(rafId===null)rafId=requestAnimationFrame(animate);}
try {
  renderer=new THREE.WebGLRenderer({antialias:true});
} catch(error) {
  status.classList.add('error');
  status.textContent='当前浏览器未能启用 WebGL 三维显示。请用支持 WebGL 的 Chrome / Edge 打开，或在浏览器设置中启用图形加速。上方仍可打开装修图纸。';
  document.querySelectorAll('aside button,aside input,aside select').forEach(e=>e.disabled=true);
  throw error;
}
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.15;
renderer.localClippingEnabled=true;
container.prepend(renderer.domElement);
renderer.domElement.tabIndex=0;
renderer.domElement.setAttribute('aria-label','三维视图：鼠标拖动旋转，滚轮缩放，右键平移');

const scene=new THREE.Scene();
scene.background=new THREE.Color('#e6ecdf');
const camera=new THREE.PerspectiveCamera(42,1,.03,220);
const controls=new OrbitControls(camera,renderer.domElement);
controls.addEventListener('start',markDirty);
controls.addEventListener('change',markDirty);
controls.enableDamping=true;controls.dampingFactor=.09;
controls.minDistance=.15;controls.maxDistance=100;
controls.maxPolarAngle=Math.PI*.52;
controls.target.set(6,3,-12);
// Normal inspection stays unshadowed; daylight shadows are opt-in.
const skyLight=new THREE.HemisphereLight(0xeaf4ff,0xa5977a,2.2);scene.add(skyLight);
const sun=new THREE.DirectionalLight(0xfff2d8,3.1);
sun.position.set(12,28,16);sun.target.position.set(6,0,-12);
sun.shadow.mapSize.set(2048,2048);
Object.assign(sun.shadow.camera,{left:-26,right:26,top:26,bottom:-26,near:.5,far:110});
sun.shadow.bias=-.0005;sun.shadow.normalBias=.035;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
scene.add(sun,sun.target);
const fill=new THREE.DirectionalLight(0xddeeff,1.5);fill.position.set(-10,12,-20);scene.add(fill);
const ground=new THREE.Mesh(new THREE.PlaneGeometry(130,130),new THREE.MeshStandardMaterial({color:0xdce2d1,roughness:1}));
ground.rotation.x=-Math.PI/2;ground.position.y=-.13;scene.add(ground);

const CLIP_PLANES={
  ground:[new THREE.Plane(new THREE.Vector3(0,-1,0),1.45)],
  upper:[new THREE.Plane(new THREE.Vector3(0,-1,0),4.75)],
  attic:[new THREE.Plane(new THREE.Vector3(0,-1,0),7.95)],
  none:[],
};
const clipBandOf=floorGroup=>['Rear2','StairShell2'].includes(floorGroup)?'upper':floorGroup==='Attic'?'attic':'ground';

const data=window.HOUSE_DESIGN;
const rooms=data?.room_specs||[];
const wardrobes=Object.values(data?.furniture||{}).flat().filter(item=>item.bedroom).map(item=>({...item,id:'wardrobe-'+item.bedroom}));
const groupNames={front:'前房一层',rear1:'后楼首层',rear2:'后楼二层'};
const engineeringNames={Structure:'梁柱结构',Electrical:'电气线路',Plumbing:'给排水管线',HVAC:'空调管路'};
const titles={whole:'整屋外观',ground:'首层布局',upper:'后楼二层',attic:'半层隔热阁楼'};
const layers={},meshes=[],uniqueMaterials=new Set(),labels=[],applianceLabels=[],openings=new Map();
let mode='whole',selectedRoom=null,indoor=false,ready=false;
let wardrobeDetail=null;
let dryingLift=null,dryingLowered=false;
const dryingCables=[];
const toWorld=(x,y,z)=>new THREE.Vector3(x,z,-y);
const engineeringSelection=()=>Object.fromEntries(engineeringGroups.map(group=>[group,$(group.toLowerCase())?.checked||false]));

const baseLighting={position:sun.position.clone(),target:sun.target.position.clone(),color:sun.color.clone(),background:scene.background.clone()};
const solarBounds=data.site_bounds||[0,0,...data.site],solarCenter=toWorld((solarBounds[0]+solarBounds[2])/2,(solarBounds[1]+solarBounds[3])/2,1);
const solarRadius=32,solarGroup=new THREE.Group();scene.add(solarGroup);solarGroup.visible=false;
const solarOrb=new THREE.Mesh(new THREE.SphereGeometry(1.3,16,12),new THREE.MeshBasicMaterial({color:0xffd27a,toneMapped:false,depthTest:false}));solarOrb.renderOrder=5;solarGroup.add(solarOrb);
const solarPoints=[];
for(let hour=6;hour<=18.001;hour+=.25)solarPoints.push(solarCenter.clone().add(new THREE.Vector3(...daylightAt(Math.min(hour,18)).direction).multiplyScalar(solarRadius)));
solarGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(solarPoints),new THREE.LineDashedMaterial({color:0xc39b51,dashSize:.7,gapSize:.35,transparent:true,opacity:.65})).computeLineDistances());
const solarLabels=[];
for(const [hour,text] of [[6,'东 · 日出'],[12,'南 · 正午'],[18,'西 · 日落']]){
 const element=document.createElement('span');element.className='solar-label';element.textContent=text;element.hidden=true;container.append(element);
 solarLabels.push({element,point:solarCenter.clone().add(new THREE.Vector3(...daylightAt(hour).direction).multiplyScalar(solarRadius))});
}
const solarSky=new THREE.Color('#dce9f5'),solarHorizon=new THREE.Color('#e7d0b3'),solarWarm=new THREE.Color('#ffb47a'),solarWhite=new THREE.Color('#fff4dd');
let solarHour=9,solarPlaying=false,lastSolarTick=0,solarShadowState=false;
function requestSolarShadow(){
 if($('sun-enabled').checked&&!wardrobeDetail)renderer.shadowMap.needsUpdate=true;
 markDirty();
}
function updateDaylight(){
 const enabled=$('sun-enabled').checked&&!wardrobeDetail,profile=daylightAt(solarHour),changed=solarShadowState!==enabled;
 solarShadowState=enabled;renderer.shadowMap.enabled=enabled;sun.castShadow=enabled;ground.receiveShadow=enabled;
 if(changed){
  for(const mesh of meshes){
   const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   const engineering=engineeringGroups.includes(mesh.userData.floorGroup);
   mesh.castShadow=enabled&&!engineering&&!materials.some(mat=>mat.transparent);
   mesh.receiveShadow=enabled&&!engineering;
  }
  for(const mat of uniqueMaterials){mat.clipShadows=true;mat.shadowSide=THREE.FrontSide;mat.needsUpdate=true;}
  ground.material.needsUpdate=true;
 }
 if(enabled){
  sun.position.copy(solarCenter).add(new THREE.Vector3(...profile.direction).multiplyScalar(solarRadius));sun.target.position.copy(solarCenter);
  sun.color.copy(solarWarm).lerp(solarWhite,profile.strength);sun.intensity=4*profile.strength;
  skyLight.intensity=.3+.7*profile.strength;fill.intensity=.12+.23*profile.strength;
  scene.background.copy(solarHorizon).lerp(solarSky,profile.strength);solarOrb.position.copy(sun.position);solarOrb.material.color.copy(sun.color);
 }else{
  sun.position.copy(baseLighting.position);sun.target.position.copy(baseLighting.target);sun.color.copy(baseLighting.color);sun.intensity=3.1;
  skyLight.intensity=2.2;fill.intensity=1.5;scene.background.copy(baseLighting.background);
 }
 solarGroup.visible=enabled&&mode==='whole'&&!indoor&&!wardrobeDetail;
 $('sun-time').value=String(solarHour);$('sun-time').setAttribute('aria-valuetext',profile.clock);$('sun-clock').value=profile.clock;
 $('sun-phase').textContent=$('sun-enabled').checked?profile.phase+' · 示意光影；房间内请使用“室内视角”。':'日照演示已关闭 · 当前为无投影查看。';
 $('sun-play').textContent=solarPlaying?'暂停播放':'播放日轨';$('sun-play').setAttribute('aria-pressed',String(solarPlaying));
 $('sun-badge').hidden=!$('sun-enabled').checked;$('sun-badge-time').textContent=profile.clock+' · 日照示意';$('sun-badge-play').textContent=solarPlaying?'暂停':'播放';
 requestSolarShadow();
}
function resetDaylight(){solarPlaying=false;solarHour=9;$('sun-enabled').checked=false;updateDaylight();}
$('sun-enabled').addEventListener('change',()=>{if(!$('sun-enabled').checked)solarPlaying=false;updateDaylight();});
$('sun-time').addEventListener('input',()=>{solarPlaying=false;solarHour=Number($('sun-time').value);$('sun-enabled').checked=true;updateDaylight();});
$('sun-time').addEventListener('change',()=>{if(innerWidth<=800)container.scrollIntoView({block:'start'});});
for(const button of document.querySelectorAll('[data-sun-hour]'))button.addEventListener('click',()=>{solarPlaying=false;solarHour=Number(button.dataset.sunHour);$('sun-enabled').checked=true;updateDaylight();if(innerWidth<=800)container.scrollIntoView({block:'start'});});
$('sun-play').addEventListener('click',()=>{const wasEnabled=$('sun-enabled').checked;solarPlaying=!solarPlaying;if(solarPlaying){if(!wasEnabled||solarHour>=18)solarHour=6;$('sun-enabled').checked=true;lastSolarTick=performance.now();}updateDaylight();if(solarPlaying&&innerWidth<=800)container.scrollIntoView({block:'start'});});
$('sun-badge-play').addEventListener('click',()=>$('sun-play').click());
$('sun-badge-off').addEventListener('click',()=>{$('sun-enabled').checked=false;solarPlaying=false;updateDaylight();});
$('sun-path').addEventListener('click',()=>{
 $('sun-enabled').checked=true;setMode('whole');$('labels').checked=false;updateVisibility();
 const target=solarCenter.clone().add(new THREE.Vector3(0,10,0)),fit=Math.max(1,1/camera.aspect);controls.maxDistance=120*fit;camera.far=220*fit;frame(target.clone().add(new THREE.Vector3(62,48,62).multiplyScalar(fit)),target);
 $('view-name').textContent='太阳东升西落 · 日轨示意';
 if(innerWidth<=800)container.scrollIntoView({block:'start'});
});

if(data?.engineering){
  const {members=[],routes=[],devices=[],circuits=[],notes=[]}=data.engineering;
  $('engineering-summary').textContent=`模型含 ${members.length} 项结构构件、${routes.length} 段线路、${devices.length} 个设备点位，${circuits.length} 个回路分组。`;
  for(const note of notes){const li=document.createElement('li');li.textContent=note;$('engineering-notes').append(li);}
}

for(const [group,name] of Object.entries(groupNames)) {
  const optgroup=document.createElement('optgroup');optgroup.label=name;
  for(const room of rooms.filter(r=>r.group===group)) {
    const option=document.createElement('option');option.value=room.id;option.textContent=room.name;optgroup.append(option);
    const label=document.createElement('button');label.className='room-label';label.textContent=room.name;label.hidden=true;
    label.addEventListener('click',()=>selectRoom(room.id));$('room-labels').append(label);
    labels.push({room,element:label});
  }
  $('room').append(optgroup);
}

function frame(position,target){markDirty();camera.fov=indoor?68:42;camera.updateProjectionMatrix();camera.position.copy(position);controls.target.copy(target);controls.update();}
function overview(){
  indoor=false;controls.maxPolarAngle=Math.PI*.52;controls.maxDistance=100;camera.far=220;
  const framing=overviewFrame(mode,data?.site,data?.site_bounds),target=toWorld(...framing.target),distance=framing.distance;
  frame(target.clone().add(new THREE.Vector3(distance*.57,distance*.68,distance*.77)),target);
}

function updateVisibility(){
  markDirty();
  ground.visible=!wardrobeDetail;
  const engineering=engineeringSelection(),view=viewState(mode,engineering);
  for(const [group,obj] of Object.entries(layers))obj.visible=view.groups.includes(group);
  if(layers.Roofs)layers.Roofs.visible=mode==='whole'&&$('roof').checked;
  if(layers.StairRoof)layers.StairRoof.visible=mode==='whole'&&$('roof').checked;
  if(layers.EntryRoof)layers.EntryRoof.visible=mode==='upper'||(mode==='whole'&&$('roof').checked);
  if(layers.BridgeCanopy)layers.BridgeCanopy.visible=mode==='whole'&&$('roof').checked;
  if(layers.CourtyardCanopy)layers.CourtyardCanopy.visible&&=$('roof').checked;
  if(layers.OutbuildingRoof)layers.OutbuildingRoof.visible=mode==='whole'&&$('roof').checked;
  if(layers.PavilionRoof)layers.PavilionRoof.visible=['whole','upper'].includes(mode)&&$('roof').checked;
  if(layers.Pavilion)layers.Pavilion.visible=mode==='upper'||(mode==='whole'&&$('roof').checked);
  if(indoor&&selectedRoom?.kind==='stair'){
    for(const name of ['StairShell1','StairShell2','StairRoof'])if(layers[name])layers[name].visible=true;
  }
  if(indoor&&selectedRoom?.id==='rear2-8'&&layers.Attic)layers.Attic.visible=true;
  if(layers.Attic&&mode==='whole'&&!$('roof').checked)layers.Attic.visible=false;
  if(layers.Terrace&&mode==='whole'&&!$('roof').checked)layers.Terrace.visible=false;
  const cut=$('cut').checked;
  for(const mat of uniqueMaterials)mat.clippingPlanes=CLIP_PLANES.none;
  for(const mesh of meshes){
    if(wardrobeDetail){
      mesh.visible=$('furniture').checked&&mesh.userData.wardrobeId===wardrobeDetail;
      continue;
    }
    if(engineeringGroups.includes(mesh.userData.floorGroup)){
      mesh.visible=view.groups.includes(mesh.userData.floorGroup)&&view.engineeringFloors.includes(mesh.userData.engineeringFloor);
      continue;
    }
    mesh.visible=!mesh.userData.furnishing||$('furniture').checked;
    if(mesh.userData.interiorCeiling)mesh.visible=indoor&&!cut;
    if(mesh.userData.ceilingLight&&cut)mesh.visible=false;
    if(cut&&mesh.userData.sectionable){
      const planes=CLIP_PLANES[clipBandOf(mesh.userData.floorGroup)];
      for(const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material])mat.clippingPlanes=planes;
    }
  }
  updateDaylight();
  updateOpeningControls();
  updateWardrobeControls();
  const selectedEngineering=engineeringGroups.filter(group=>engineering[group]);
  const unavailable=selectedEngineering.filter(group=>!layers[group]);
  const messages=[];
  if(unavailable.length)messages.push(`${unavailable.map(group=>engineeringNames[group]).join('、')}未包含在当前模型中，请使用当前 P／Q 版模型。`);
  if(mode==='attic'&&(engineering.Electrical||engineering.Plumbing))messages.push('阁楼仅显示上层承重示意，水电层暂不显示。');
  if(!messages.length)messages.push(selectedEngineering.length?'已按当前楼层筛选；管线可透过墙面查看。':'工程层默认关闭，勾选后按当前楼层显示。');
  $('engineering-status').textContent=messages.join(' ');
  $('engineering-legend').hidden=!selectedEngineering.length;
  document.querySelectorAll('[data-mode]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.mode===mode)));
  $('roof').disabled=!['whole','upper'].includes(mode);
  const detailWardrobe=wardrobes.find(item=>item.id===wardrobeDetail);
  const wardrobeSize=detailWardrobe&&[detailWardrobe.bounds[3]-detailWardrobe.bounds[1],detailWardrobe.bounds[2]-detailWardrobe.bounds[0],detailWardrobe.height].map(v=>Math.round(v*1000)).join(' × ');
  $('view-name').textContent=detailWardrobe?detailWardrobe.name+' · 收纳设计':selectedRoom?`${selectedRoom.name} · ${indoor?'室内视角':'布局'}`:titles[mode];
  $('view-name').nextElementSibling.textContent=detailWardrobe?`${wardrobeSize} mm（宽×深×高） · 挂衣杆 ${Math.round(detailWardrobe.rail_height*1000)} mm`:`${data?.version||'精装方案 P／Q · 浅色精装与水电深化'} · 米为模型单位`;
  if(!selectedRoom){
    const descriptions={
      whole:'2026-11-20 浅色精装 P／Q 版：门窗支持单独及全部开关，东西院墙补高封至连廊板底 +3.42m；中庭设夹胶中空玻璃顶、夏季电动遮阳天幕与东侧排热天窗，台阶前缘嵌防滑条并暗藏感应灯带。厨卫墙砖通铺到顶、全屋衣柜与高柜补到顶封板、通堂与堂屋去波导线、客厅/家庭厅升级通顶电视背景配 200mm 悬空电视柜。西廊下设三台洗烘设备与晾衣区，二楼洗衣机移至后楼过厅凹位，亭内改电动升降晾衣并保留水池。右前方杂物屋 3.6×7.4m、门前空地标示 2 车位与西侧花池。',
      ground:'后楼西起居、东老人房；堂屋圆桌南移 300mm 兼餐叙会客，配薄款备餐柜、防溅背板与轨道插座，原堂屋到家务前室敞口封闭。西公卫经起居室北门到达；老人套卫外移楼梯北侧（墙砖通铺到顶、电热毛巾架、储物镜柜与壁龛），原湿区并入私用休闲区。厨房墙砖到顶，补冰箱顶柜与北墙封闭吊柜，双猛火灶与独立烟道沿东外墙上排；避雨门厅改双格开放鞋格配接水托盘。',
      upper:'封闭梯经侧主门、独立过道到公共过厅和家庭厅，不穿卧室。家庭厅通顶电视背景配悬空电视柜，双人书桌向东衔接共享高柜；主卧西窗改内嵌罗马帘，次卧北窗齐台短帘。次卧套卫移至梯间北侧，原湿区归入书桌区。二楼洗衣机移至后楼过厅北墙凹位；前屋露台西侧亭内电动升降晾衣、东侧增户外茶座花箱，水池旁留水枪快接口。',
      attic:'后楼通风隔热阁楼沿用红色琉璃瓦，不作常住卧室。东侧套卫采用独立平屋顶，随整屋屋顶开关显示。',
    };
    $('room-info').replaceChildren();const title=document.createElement('strong');title.textContent=titles[mode];
    const p=document.createElement('p');p.textContent=descriptions[mode];$('room-info').append(title,p);
  }
}

function setMode(next){
  wardrobeDetail=null;
  viewState(next);mode=next;selectedRoom=null;$('room').value='';indoor=false;
  $('cut').checked=viewState(mode).cutWalls;$('roof').checked=mode==='whole'||mode==='upper';
  $('labels').checked=mode==='ground'||mode==='upper';
  updateVisibility();overview();
}

function roomInfo(room){
  const [x1,y1,x2,y2]=room.inner;
  const names=data.furniture[room.group].filter(f=>f.room===room.index&&!['chair','nightstand'].includes(f.kind)).map(f=>f.name);
  const decorations=(data.decorations?.[room.group]||[]).filter(item=>item.room===room.index);
  const materials={oak:'木色饰面',quartz:'浅色石英石',metal:'金属',accent:'暖灰背景板',fabric:'暖米色织物',light:'暖色灯光'};
  const title=document.createElement('strong');title.textContent=`${groupNames[room.group]} · ${room.name}`;
  const size=document.createElement('p');size.textContent=room.shape_note?`${room.shape_note} · ${room.finish}`:`参考净尺寸 ${(x2-x1).toFixed(2)} × ${(y2-y1).toFixed(2)} 米 · ${room.finish}`;
  const notes={
    'rear2-7':'二层东套卫（2.70×2.28m）洁具重排：南墙设 1.20m 宽储物洗手台与镜柜，东墙坐便器居中（两侧净距 ≥450mm），北侧淋浴配壁龛与恒温花洒，墙砖绕窗通铺到顶并配电热毛巾架。',
    'front-0':'纯厨房深度优化：内门改单扇吊轨玻璃移门避开冰箱；电饭煲/电饼铛统一移至北墙小家电台面，双猛火灶南移腾出 870mm 黄金切配备菜区；墙砖到顶、冰箱顶柜、北墙三门封闭吊柜与厨房专用空调（AC-8）齐备。',
    'front-1':'临街厚重木色双开大门配深石门套；北口朝中庭增设 2.4m 双轨防风推拉玻璃门（冬夏防风保温）与北端浅木格栅端景屏风，地面石纹砖通铺去波导线。',
    'front-2':'由通堂西侧内门进入，木门向客房内开；1.8m 床头朝西，留浅橡木纹地面、到顶衣柜、简平顶与床尾通行空间。',
    'rear1-0':'西侧起居室，通顶电视背景墙与木格栅落地，配离地 200mm 悬空电视柜与底灯，保留极简双眼皮边吊；落地灯移出北门扫掠区，北门扩宽至 900mm 通干区洗手前室。',
    'rear1-1':'西公卫由东侧干区 900mm 适老内开门进入，洗手台已外置实现干湿分离，内部坐便与淋浴更宽敞，墙砖通铺到顶并配电热毛巾架。',
    'rear1-2':'撤销冗余洗衣机升级为干区外置洗手台（1.12m 宽）＋扫拖机器人家政收纳柜，东侧实墙预留后楼集中热源与净水接口，彻底实现公卫干湿分离。',
    'rear1-3':'南侧双轨横拉玻璃门朝院；1.20m 六人圆桌南移 300mm 兼餐叙会客，新增堂屋空调（AC-7）；北墙浅橡木护墙配 2.2m 薄款备餐茶水柜、防溅背板、轨道插座及东侧移动保温传菜餐车。',
    'rear1-5':'东侧老人卧室，2.20m 双人床在北侧内区，东墙（靠楼梯间）加强隔音，北窗加宽至 1.05m；空调 AC-3 移至梳妆台上方且外机改东外墙短管（~5m）；床头预留 SOS 呼叫底盒与低位起夜灯带。',
    'rear1-6':'西墙五列 2000mm 到顶平开衣柜（顶部加封板防积灰），北窗下软椅、矮边柜与阅读灯；中部通路顺畅直达东侧套卫。',
    'rear1-7':'梯间北侧新老人套卫（2.70×2.28m）洁具重排：南墙 1.20m 宽开放下层洗手台，东墙坐便居中（两侧净距 ≥450mm，预留扶手与 SOS 呼叫位），北侧无高差微坡淋浴配座凳与恒温花洒，墙砖到顶配电热毛巾架。',
    'rear1-8':'西门接后楼有顶门廊，北门通封闭楼梯；东窗下改双格开放鞋格（内配可取出带翻边接水托盘），挂衣钩移至东窗北侧并加浅橡木防污背板。',
    'rear2-0':'主卧 2.20m 双人床，西窗升级三玻两腔 Low-E 与内嵌全遮光蜂巢隔热帘，西墙北段设梳妆台；北侧衣帽区五列 2000mm 到顶衣柜，简平顶不积灰。',
    'rear2-3':'二层家庭厅，东侧通顶电视背景墙（加隔音毡防干扰次卧）配 200mm 悬空电视柜与底灯；保留极简双眼皮边吊；北墙双人书桌衔接共享到顶高柜并配悬浮书架。',
    'rear2-9':'东侧主门接封闭梯南端顶平台；由短过道向南至公共过厅，再到家庭厅，不穿卧室。北侧门进入 1.8m 双人床次卧。',
    'rear2-8':'东北接侧门入户过道；南侧左右各 900mm 小门接双连廊。西段北墙设洗烘一体机凹位，前方约 1000mm 操作带，接 DB2-W1 专用回路与独立排水。',
    'rear2-5':'L 形次卧设 1.80m 双人床，床尾 950mm、南侧 830mm 通路，空调 AC-5 外机就近东外墙短管（~5m），北窗加宽至 1.05m 配齐窗台短帘。',
    'rear2-6':'西侧独立五列 2000×550mm 到顶平开衣柜（加顶封板），1500mm 书桌置于北窗下；床尾转弯带 710mm，通往东侧套卫。',
  };
  const note=room.kind==='stair'?'墙体与顶盖围合；20级 × 165 mm，梯段1050 mm，中间平台1050 mm；南端顶平台接二层侧主门，首层入口朝南。':notes[room.id]||'';
  const detail=document.createElement('p');detail.textContent=[names.join('、'),note].filter(Boolean).join('。')||'保持通行。';
  const finish=document.createElement('p');finish.textContent=decorations.length?`装修细节 ${decorations.length} 项 · 主要材料：${[...new Set(decorations.map(item=>materials[item.material]||item.material))].slice(0,3).join('、')}。`:'无固定装修配件，保持通行。';
  $('room-info').replaceChildren(title,size,detail,finish);
  const wardrobe=wardrobes.find(item=>item.bedroom===room.id||`${room.group}-${item.room}`===room.id);
  if(wardrobe){
    const button=document.createElement('button');button.textContent='打开本卧室衣柜 · 查看内部';
    button.addEventListener('click',()=>{setWardrobe(wardrobe.id,'interior');focusWardrobe(wardrobe.id);});
    $('room-info').append(button);
  }
  const rendering=data.interior_renderings?.find(item=>item.room===room.id);
  if(rendering){const p=document.createElement('p'),link=document.createElement('a');link.href=rendering.path;link.textContent='查看本房间高清精装效果图';p.append(link);if(data.interior_rendering_note)p.append(document.createTextNode(' · '+data.interior_rendering_note));$('room-info').append(p);}
}

function selectRoom(id,eye=false){
  const room=rooms.find(r=>r.id===id);if(!room)return;
  wardrobeDetail=null;
  mode=room.group==='rear2'?'upper':'ground';selectedRoom=room;indoor=eye;$('room').value=id;
  $('roof').checked=false;$('cut').checked=!eye;$('labels').checked=!eye;
  updateVisibility();roomInfo(room);
  const [x1,y1,x2,y2]=room.bounds,cx=(x1+x2)/2,cy=(y1+y2)/2,z=room.floor;
  if(eye){
    const [eyeX,eyeY,eyeZ]=roomEye(room);
    const target=room.group==='front'&&room.index===0?toWorld(10.05,5.2,z+1.1):room.id==='front-2'?toWorld(1.8,2.3,z+1.1):room.kind==='stair'?toWorld(z>3?12.35:eyeX,eyeY+2.4,z>3?z+.15:z+1.25):room.id==='rear1-5'?toWorld(10.35,20.25,1.30):room.id==='rear2-5'?toWorld(10.0,20.25,z+1.25):room.id==='rear1-6'?toWorld(9.7,23.25,z+1.0):room.id==='rear2-6'?toWorld(9.45,23.25,z+1.3):room.id==='rear2-9'?toWorld(11.28,17.55,z+1.45):room.id==='rear2-8'?toWorld(x2-.7,eyeY,z+1.45):toWorld(cx,Math.min(y2-.3,eyeY+1.8),z+1.25);
    frame(toWorld(eyeX,eyeY,eyeZ),target);
  }else{
    const target=toWorld(cx,cy,z+.55),d=Math.max(x2-x1,y2-y1)*1.7;
    frame(target.clone().add(new THREE.Vector3(d*.5,d*.95,d*.8)),target);
  }
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
}

function topView(){
  if(wardrobeDetail&&selectedRoom)roomInfo(selectedRoom);
  wardrobeDetail=null;
  indoor=false;let target,d;
  if(selectedRoom){const [x1,y1,x2,y2]=selectedRoom.bounds;target=toWorld((x1+x2)/2,(y1+y2)/2,selectedRoom.floor+.05);d=Math.max(x2-x1,y2-y1)*1.55;}
  else {const framing=overviewFrame(mode,data?.site,data?.site_bounds);target=toWorld(framing.target[0],framing.target[1],mode==='attic'?6.9:mode==='upper'?3.6:1);d=framing.topDistance;}
  $('cut').checked=true;if(mode==='whole'){mode='ground';$('roof').checked=false;}
  frame(target.clone().add(new THREE.Vector3(0,d,.025)),target);updateVisibility();
}

for(const btn of document.querySelectorAll('[data-mode]'))btn.addEventListener('click',()=>setMode(btn.dataset.mode));
for(const id of ['roof','cut','labels','furniture','appliance-labels',...engineeringGroups.map(group=>group.toLowerCase())])$(id).addEventListener('change',updateVisibility);
$('room').addEventListener('change',()=>{$('room').value?selectRoom($('room').value):setMode(mode);});
$('room-top').addEventListener('click',()=>{if(!selectedRoom)selectRoom(mode==='upper'?'rear2-0':'front-0');topView();});
$('room-eye').addEventListener('click',()=>selectRoom(selectedRoom?.id||(mode==='upper'?'rear2-0':'front-0'),true));
$('entry-circulation').addEventListener('click',()=>selectRoom('rear2-9'));
$('rain-entry').addEventListener('click',()=>{
  setMode('whole');selectedRoom=rooms.find(room=>room.id==='rear1-8');$('room').value=selectedRoom.id;
  updateVisibility();roomInfo(selectedRoom);
  const target=toWorld(12.5,15.8,1.6);frame(target.clone().add(new THREE.Vector3(8,6,7)),target);
  $('view-name').textContent='避雨门厅 · 外观';
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
$('east-canopy').addEventListener('click',()=>{
  $('roof').checked=true;setMode('whole');const target=toWorld(10.8,10.5,4.8);
  frame(target.clone().add(new THREE.Vector3(10,7,8)),target);
  $('view-name').textContent='二层东侧雨廊';
  const title=document.createElement('strong');title.textContent='二层东侧雨廊 · 深色细框透光顶';
  const note=document.createElement('p');note.textContent='东连廊保留原高位雨棚和向东收水，与二层挑空口的低位玻璃顶分开。';
  $('room-info').replaceChildren(title,note);
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
$('terrace-design').addEventListener('click',()=>{setMode('upper');const t=toWorld(6,3.8,3.9);frame(t.clone().add(new THREE.Vector3(8,10,9)),t);$('view-name').textContent='开放娱乐晾晒露台';const p=document.createElement('p');p.textContent='西侧亭内为电动升降晾衣、水池与收纳，东侧增设户外休闲茶座与花箱；洗衣机移至后楼过厅，中部活动及两侧连廊通行；排烟立管在外侧。荷载、防水与固定需深化。';$('room-info').replaceChildren(p);});
$('courtyard-canopy').addEventListener('click',()=>{
  setMode('upper');$('labels').checked=false;updateVisibility();
  const [x1,y1,x2,y2]=data.courtyard_canopy.bounds;
  const target=toWorld((x1+x2)/2,(y1+y2)/2,data.courtyard_canopy.west_z);
  frame(target.clone().add(new THREE.Vector3(11,9,-3).multiplyScalar(Math.max(1,1.12/camera.aspect))),target);
  $('view-name').textContent='中庭分格玻璃顶';
  const note=document.createElement('p');note.textContent='夹胶中空 Low-E 玻璃只封二层挑空口，配夏季电动遮阳天幕与东侧排热天窗，不可踩踏。水枪快接口在前屋露台水池柜东侧；西侧集水槽设可提取拦污篮，主排水与独立溢流分开。';
  $('room-info').replaceChildren(note);
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
$('forecourt-design').addEventListener('click',()=>{setMode('whole');const t=toWorld(7.5,-2,1);frame(t.clone().add(new THREE.Vector3(-13,13,17)),t);$('view-name').textContent='门前空地与右侧杂物屋';const p=document.createElement('p');p.textContent='门前空地暂按 8 米深，标示 2 车位与西侧花池；大门右前方一层杂物屋暂按 3.6×7.4 米，统一压顶、勒脚与雨篷，西门朝中部空地。尺寸和地界需实测。';$('room-info').replaceChildren(p);});
$('decoration-design').addEventListener('click',()=>{$('furniture').checked=true;selectRoom('rear2-3');});
$('top').addEventListener('click',topView);
$('septic').addEventListener('click',()=>{
  setMode('whole');$('plumbing').checked=true;updateVisibility();
  const [x1,y1,x2,y2]=data?.engineering?.septic?.bounds||[8,25.9,11.6,28.3];
  const target=toWorld((x1+x2)/2,(y1+y2)/2,0);
  frame(target.clone().add(new THREE.Vector3(7,9,-7)),target);
  $('view-name').textContent='屋后排污与化粪池（示意）';
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
$('reset').addEventListener('click',()=>{resetDaylight();setDrying(false);for(const opening of openings.values())opening.kind==='wardrobe'?setWardrobe(opening.id,'closed'):setOpening(opening,opening.defaultOpen);$('appliance-labels').checked=true;$('furniture').checked=true;for(const group of engineeringGroups)$(group.toLowerCase()).checked=false;setMode('whole');});
$('screenshot').addEventListener('click',()=>{renderer.render(scene,camera);const a=document.createElement('a');a.href=renderer.domElement.toDataURL('image/png');a.download=`院居-${selectedRoom?.name||titles[mode]}.png`;a.click();});
$('fullscreen').addEventListener('click',async()=>{try{document.fullscreenElement?await document.exitFullscreen():await container.requestFullscreen();}catch{$('render-status').textContent='浏览器未允许全屏，可最大化窗口查看。';}});
renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();status.hidden=false;status.textContent='三维显示连接已中断，请刷新页面重新打开。';});
const resize=()=>{const {width,height}=container.getBoundingClientRect();if(width<=0||height<=0)return;renderer.setSize(width,height);camera.aspect=width/height;camera.updateProjectionMatrix();markDirty();};
new ResizeObserver(resize).observe(container);resize();overview();

function updateOpeningControls(){
  const opening=openings.get($('opening').value);
  $('opening-toggle').disabled=!opening;$('opening-focus').disabled=!opening;
  $('opening-toggle').textContent=opening?(opening.open?'关闭这扇'+(opening.kind==='door'?'门':'窗'):'打开这扇'+(opening.kind==='door'?'门':'窗')):'打开 / 关闭';
  $('opening-toggle').setAttribute('aria-pressed',String(!!opening?.open));
  const buildingOpenings=[...openings.values()].filter(o=>o.kind!=='wardrobe'),count=buildingOpenings.filter(o=>o.open).length;
  $('opening-status').textContent=opening?`${opening.label} · ${opening.open?'已打开':'已关闭'} · 共 ${buildingOpenings.length} 处，${count} 处打开`:`共 ${buildingOpenings.length} 处门窗，${count} 处打开。窗为推拉示意。`;
}
function setOpening(opening,open){
  opening.open=open;
  for(const part of opening.parts){
    part.group.position.copy(part.closedPosition);
    if(part.meta.motion==='hinge')part.group.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),open?part.meta.openAngle:part.meta.closedAngle);
    else if(open)part.group.position.add(new THREE.Vector3(part.meta.travel,0,0).applyQuaternion(part.group.quaternion));
  }
  requestSolarShadow();
}
function toggleOpening(id,doorIndex){
  const opening=openings.get(id);if(!opening)return;
  if(opening.kind==='wardrobe'){
    if(doorIndex===undefined)setWardrobe(id,opening.open?'closed':'open');
    else{
      const part=opening.parts.find(p=>p.meta.panelIndex===doorIndex);if(!part)return;
      part.open=!part.open;
      if(part.open)part.group.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),part.meta.openAngle);
      else part.group.quaternion.copy(part.closedQuaternion);
      opening.open=opening.parts.some(p=>p.open);opening.view=opening.parts.every(p=>p.open)?'open':opening.open?'partial':'closed';
      $('wardrobe').value=id;requestSolarShadow();
    }
    updateWardrobeControls();return;
  }
  $('opening').value=id;setOpening(opening,!opening.open);updateOpeningControls();
}
$('opening').addEventListener('change',updateOpeningControls);
$('opening-toggle').addEventListener('click',()=>toggleOpening($('opening').value));
for(const [id,open] of [['open-all',true],['close-all',false]])$(id).addEventListener('click',()=>{for(const opening of openings.values())if(opening.kind!=='wardrobe')setOpening(opening,open);updateOpeningControls();});

function setWardrobe(id,view){
  const opening=openings.get(id);if(!opening||opening.kind!=='wardrobe')return;
  $('wardrobe').value=id;opening.view=view;opening.open=view==='open';
  for(const part of opening.parts){
    part.group.visible=view!=='interior';part.group.position.copy(part.closedPosition);
    part.open=view==='open';
    if(part.open)part.group.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),part.meta.openAngle);
    else part.group.quaternion.copy(part.closedQuaternion);
  }
  requestSolarShadow();
}
function updateWardrobeControls(){
  const wardrobe=wardrobes.find(item=>item.id===$('wardrobe').value),opening=openings.get(wardrobe?.id);
  const view=opening?.view||'closed';
  const names={closed:'五扇柜门已关闭',open:'五扇柜门已打开',partial:'部分柜门打开 · 可逐扇点击开关',interior:'五列内部展示 · 柜门暂时隐藏'};
  $('wardrobe-status').textContent=wardrobe?`${wardrobe.name} · ${names[view]}。${wardrobe.layout}。`:'请选择衣柜。';
  for(const button of document.querySelectorAll('[data-wardrobe-view]'))button.setAttribute('aria-pressed',String(button.dataset.wardrobeView===view));
}
function focusWardrobe(id){
  const wardrobe=wardrobes.find(item=>item.id===id);if(!wardrobe)return;
  selectRoom(wardrobe.bedroom);wardrobeDetail=id;$('wardrobe').value=id;
  $('furniture').checked=true;$('labels').checked=false;$('cut').checked=false;
  updateVisibility();
  const [a,b,c,d]=wardrobe.bounds,z=selectedRoom.floor,front=wardrobe.mirrored?c:a,sign=wardrobe.mirrored?1:-1;
  const target=toWorld((a+c)/2,(b+d)/2,z+wardrobe.height/2);
  frame(toWorld(front+sign*4.0,(b+d)/2-sign*.7,z+1.50),target);
  const title=document.createElement('strong');title.textContent=`${wardrobe.name} · ${Math.round((d-b)*1000)} × ${Math.round((c-a)*1000)} × ${Math.round(wardrobe.height*1000)} mm（宽×深×高）`;
  const note=document.createElement('p');note.textContent=`${wardrobe.layout}。挂衣杆高 ${Math.round(wardrobe.rail_height*1000)} mm，顶层板高 2080 mm，顶部加到顶封板防积灰；木色柜体与细金属拉手。`;
  const help=document.createElement('p');help.textContent='可拖动旋转查看；“打开五扇门”演示平开，也可点击单扇柜门开关。“查看全部内部”隐藏五扇门。平开门向外约400mm，开柜与通行分时使用。';
  $('room-info').replaceChildren(title,note,help);
}
$('wardrobe').addEventListener('change',()=>focusWardrobe($('wardrobe').value));
$('wardrobe-focus').addEventListener('click',()=>focusWardrobe($('wardrobe').value));
$('wardrobe-room').addEventListener('click',()=>{const wardrobe=wardrobes.find(item=>item.id===$('wardrobe').value);if(wardrobe)selectRoom(wardrobe.bedroom);});
for(const button of document.querySelectorAll('[data-wardrobe-view]'))button.addEventListener('click',()=>{
  setWardrobe($('wardrobe').value,button.dataset.wardrobeView);focusWardrobe($('wardrobe').value);
});
$('opening-focus').addEventListener('click',()=>{
  const opening=openings.get($('opening').value);if(!opening)return;
  setMode(['Rear2','StairShell2'].includes(opening.floorGroup)?'upper':'ground');
  $('cut').checked=false;$('labels').checked=false;updateVisibility();
  const normal=new THREE.Vector3(0,0,1).applyAxisAngle(new THREE.Vector3(0,1,0),opening.closedAngle);
  frame(opening.center.clone().addScaledVector(normal,3.4).add(new THREE.Vector3(0,1.1,0)),opening.center);
  $('view-name').textContent=opening.label;
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
const picker=new THREE.Raycaster(),pointer=new THREE.Vector2(),activePointers=new Set();
let pointerStart=null;
renderer.domElement.addEventListener('pointerdown',event=>{
  activePointers.add(event.pointerId);
  pointerStart=activePointers.size===1&&event.button===0?{x:event.clientX,y:event.clientY,moved:false}:null;
});
renderer.domElement.addEventListener('pointermove',event=>{if(pointerStart&&Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)>6)pointerStart.moved=true;});
renderer.domElement.addEventListener('pointercancel',event=>{activePointers.delete(event.pointerId);pointerStart=null;});
renderer.domElement.addEventListener('pointerup',event=>{
  const start=pointerStart;activePointers.delete(event.pointerId);pointerStart=null;
  if(!start||start.moved||activePointers.size||event.button!==0||!ready)return;
  const rect=renderer.domElement.getBoundingClientRect();
  pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
  scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);picker.setFromCamera(pointer,camera);
  for(const hit of picker.intersectObjects(meshes,false)){
    const mesh=hit.object;let visible=true;
    for(let node=mesh;node;node=node.parent)if(!node.visible){visible=false;break;}
    if(!visible)continue;
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    if(materials.some(mat=>mat.clippingPlanes?.some(plane=>plane.distanceToPoint(hit.point)<0)))continue;
    if(mesh.userData.openingId)toggleOpening(mesh.userData.openingId,mesh.userData.wardrobeDoorIndex);
    break;
  }
});
$('laundry-design').addEventListener('click',()=>{
  setMode('ground');$('cut').checked=false;updateVisibility();
  const target=toWorld(1.15,8.95,1.4);frame(toWorld(6.7,11.5,3.0),target);
  $('view-name').textContent='西连廊下 · 院内洗衣区';
  $('room-info').textContent='约2米洗衣区：主洗衣机＋叠放烘干机＋分区洗衣机，配洗衣池、台面和吊柜；前方约1.2米操作区。北侧两柱之间设可升降晾衣架，洗衣污废水与雨水分开。';
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
$('pavilion-design').addEventListener('click',()=>{setMode('upper');$('roof').checked=true;$('cut').checked=false;$('labels').checked=false;updateVisibility();const target=toWorld(3.1,3.5,4.6);frame(toWorld(9,-2,8),target);$('view-name').textContent='二楼亭子 · 电动升降晾衣';$('room-info').textContent='亭内改为电动升降晾衣区，北侧水池和收纳保留；桌椅及东侧旧晾衣架取消。洗衣机已移到后楼二层过厅。使用升起／降下按钮查看状态，显示屋顶可切换亭顶。';if(innerWidth<=800)container.scrollIntoView({block:'start'});});
$('upper-laundry').addEventListener('click',()=>{
  selectRoom('rear2-8');indoor=true;$('cut').checked=false;$('labels').checked=false;updateVisibility();
  frame(toWorld(3.68,14.84,4.80),toWorld(3.68,16.10,4.40));
  $('view-name').textContent='二楼过厅 · 洗烘一体机';
  $('room-info').textContent='按蓝框移到主卧前过厅北侧凹位，机身向北后退，前方约1000mm通行/操作空间；保留主卧入口与床位。专用DB2-W1回路，插座和水阀分置上方两侧，独立排水立管沿西外墙接污废水井。勾选电气、给排水可查看连接；机器前开门与走人分时使用，最终按机型核尺寸。';
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
$('kitchen-appliances').addEventListener('click',()=>{$('appliance-labels').checked=true;selectRoom('front-0');});
const kitchenKinds=new Set(['hob','sink','fridge','dishwasher','microwave','griddle','ricecooker','oven','coffee']);
function setDrying(lowered){
  dryingLowered=lowered;if(!dryingLift)return;
  const travel=lowered?dryingLift.meta.liftTravel:0;
  dryingLift.group.position.copy(dryingLift.closedPosition).add(new THREE.Vector3(0,-travel,0));
  for(const part of dryingCables)part.group.scale.y=part.closedScale.y*(1+travel/part.meta.cableLength);
  $('drying-status').textContent=lowered?'已降下 · 晾衣杆距地约1250mm，挂衣时下方保持净空。':'已升起 · 晾衣杆距地约2250mm；实际长衣下摆高度按衣物核对。';
  if(data.terrace_drying?.verification)$('drying-status').textContent+=' 承重、锚固和室外机型尚未核定。';
  $('drying-up').setAttribute('aria-pressed',String(!lowered));$('drying-down').setAttribute('aria-pressed',String(lowered));requestSolarShadow();
}
$('drying-up').addEventListener('click',()=>setDrying(false));
$('drying-down').addEventListener('click',()=>setDrying(true));
$('drying-focus').addEventListener('click',()=>{
  setMode('upper');$('roof').checked=false;$('cut').checked=false;$('labels').checked=false;updateVisibility();
  frame(toWorld(7.6,-.5,7.8),toWorld(3.15,3.2,5.1));$('view-name').textContent='亭内电动升降晾衣区';
  $('room-info').textContent='按蓝框将亭内改为电动升降晾衣区，原桌椅和东侧落地架已取消。北侧水池与收纳保留，台前名义约700mm；升起约2250mm、降下约1250mm，中央东侧通路留空。独立DB0-D1回路、带停止墙控，设备安装支架跨接亭梁；载荷、锚固及防雨等级按机型深化。';
  if(innerWidth<=800)container.scrollIntoView({block:'start'});
});
for(const item of data.furniture.front.filter(f=>f.room===0&&kitchenKinds.has(f.kind))){
  const element=document.createElement('span');element.className='appliance-label';element.hidden=true;
  element.textContent=item.name.replace(/（示意）|预留600|预留|操作位| \/ 咖啡台/g,'');container.append(element);
  const [a,b,c,d]=item.bounds;
  applianceLabels.push({element,point:toWorld((a+c)/2,(b+d)/2,.3+(item.z||0)+item.height+.13)});
}

function groupOf(mesh){let node=mesh;while(node){if(node.userData.floorGroup)return node.userData.floorGroup;node=node.parent;}return 'Site';}

function loadFallbackScript(src){
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=src;script.onload=resolve;
    script.onerror=()=>reject(new Error('模型文件未完整加载，请保留 model 与 viewer 文件夹在页面旁边。'));
    document.head.append(script);
  });
}

async function fetchGlb(loader){
  if(window.HOUSE_MODEL){
    status.textContent='正在解析三维模型…';
    return loader.parseAsync(Uint8Array.from(atob(window.HOUSE_MODEL),c=>c.charCodeAt(0)).buffer,'');
  }
  const url=window.HOUSE_MODEL_URL||(location.protocol!=='file:'?'model/courtyard-house.glb':null);
  if(url){
    return loader.loadAsync(url,event=>{
      if(event.lengthComputable&&event.total>0){
        const pct=Math.min(100,Math.round(event.loaded/event.total*100));
        status.textContent=`正在加载三维模型… ${pct}% (${(event.loaded/1048576).toFixed(1)} / ${(event.total/1048576).toFixed(1)} MiB)`;
      }else if(event.loaded>0){
        status.textContent=`正在加载三维模型… ${(event.loaded/1048576).toFixed(1)} MiB`;
      }
    });
  }
  status.textContent='正在加载本地离线三维模型…';
  await loadFallbackScript('model/scene-data.js');
  if(!window.HOUSE_MODEL)throw new Error('模型文件未完整加载，请保留 model 与 viewer 文件夹在页面旁边。');
  return loader.parseAsync(Uint8Array.from(atob(window.HOUSE_MODEL),c=>c.charCodeAt(0)).buffer,'');
}

async function createDracoLoader(){
  const dracoLoader=new DRACOLoader();
  if(!window.HOUSE_DRACO_WRAPPER&&location.protocol==='file:'){
    await loadFallbackScript('vendor/draco/draco-inline.js');
  }
  if(window.HOUSE_DRACO_WRAPPER&&window.HOUSE_DRACO_WASM){
    const wrapper=window.HOUSE_DRACO_WRAPPER;
    const wasmB64=window.HOUSE_DRACO_WASM;
    dracoLoader._loadLibrary=url=>Promise.resolve(
      url.endsWith('.wasm')?Uint8Array.from(atob(wasmB64),c=>c.charCodeAt(0)).buffer:wrapper
    );
  }else{
    dracoLoader.setDecoderPath('vendor/draco/');
  }
  return dracoLoader;
}

async function load(){
  if(!data)throw new Error('设计数据未加载，请保留 model 与 viewer 文件夹在页面旁边。');
  const loader=new GLTFLoader();
  const dracoLoader=await createDracoLoader();
  loader.setDRACOLoader(dracoLoader);
  let gltf;
  try{
    gltf=await fetchGlb(loader);
  }finally{
    dracoLoader.dispose();
  }
  window.HOUSE_DRACO_WRAPPER=null;window.HOUSE_DRACO_WASM=null;
  status.textContent='正在准备三维场景…';
  const root=gltf.scene;root.updateMatrixWorld(true);
  const buckets=new Map(),moving=new Map(),materialCache=new Map();
  root.traverse(obj=>{
    const meta=obj.userData;if((!meta.motion||!meta.openingId)&&!meta.motorizedDryingId&&!meta.motorizedCable)return;
    const group=new THREE.Group();obj.matrixWorld.decompose(group.position,group.quaternion,group.scale);
    const part={group,meta,closedPosition:group.position.clone(),closedQuaternion:group.quaternion.clone()};
    if(meta.motion==='slide'&&meta.defaultOpen)part.closedPosition.sub(new THREE.Vector3(meta.travel,0,0).applyQuaternion(group.quaternion));
    moving.set(obj,part);
    if(meta.motorizedDryingId||meta.motorizedCable){
      if(meta.motorizedDryingId)dryingLift=part;
      else{part.closedScale=group.scale.clone();dryingCables.push(part);}
      if(!layers[meta.floorGroup]){layers[meta.floorGroup]=new THREE.Group();scene.add(layers[meta.floorGroup]);}
      layers[meta.floorGroup].add(group);return;
    }
    if(!openings.has(meta.openingId))openings.set(meta.openingId,{id:meta.openingId,label:meta.openingLabel,kind:meta.openingKind,motion:meta.motion,floorGroup:meta.floorGroup,defaultOpen:meta.defaultOpen,open:meta.defaultOpen,closedAngle:meta.closedAngle??new THREE.Euler().setFromQuaternion(group.quaternion).y,parts:[]});
    openings.get(meta.openingId).parts.push(part);
    if(!layers[meta.floorGroup]){layers[meta.floorGroup]=new THREE.Group();scene.add(layers[meta.floorGroup]);}
    layers[meta.floorGroup].add(group);
  });
  root.traverse(obj=>{
    if(!obj.isMesh)return;
    const group=groupOf(obj),meta={...obj.userData,floorGroup:group};
    let pivot=obj.parent;while(pivot&&!moving.has(pivot))pivot=pivot.parent;
    const part=moving.get(pivot);
    meta.ceilingLight=!!meta.ceilingLight||obj.name.startsWith('Ceiling_light');
    meta.furnishing=!!meta.furnishing||!!meta.fixtureId||!!meta.fixtureIds||/^(Timber_table|Table_leg|Chair_|Storage_(north_shelf|east_shelf|shelf_upright|covered_box))/.test(obj.name);
    const attributes=Object.entries(obj.geometry.attributes).sort().map(([name,attr])=>`${name}:${attr.itemSize}:${attr.array.constructor.name}:${attr.normalized}`).join(',');
    // Keep wardrobes and transparent fixtures separate for isolation and depth sorting.
    const identity=meta.wardrobeId||(obj.material.transparent?meta.fixtureId:'')||'';
    const key=[group,pivot?.uuid||'',meta.openingId||'',meta.engineeringFloor||'',obj.material.uuid,!!meta.sectionable,identity,!!meta.ceilingLight,!!meta.interiorCeiling,!!meta.furnishing,!!obj.geometry.index,attributes].join('|');
    if(!buckets.has(key))buckets.set(key,{material:obj.material,meta,part,fixtureIds:new Set(),geometries:[]});
    const bucket=buckets.get(key);
    if(meta.fixtureId)bucket.fixtureIds.add(meta.fixtureId);
    if(typeof meta.fixtureIds==='string')for(const fid of meta.fixtureIds.split(','))if(fid)bucket.fixtureIds.add(fid);
    else if(Array.isArray(meta.fixtureIds))for(const fid of meta.fixtureIds)if(fid)bucket.fixtureIds.add(fid);
    const geom=obj.geometry.clone();geom.applyMatrix4(part?new THREE.Matrix4().copy(pivot.matrixWorld).invert().multiply(obj.matrixWorld):obj.matrixWorld);bucket.geometries.push(geom);
  });
  for(const {material,meta,part,fixtureIds,geometries} of buckets.values()){
    const merged=geometries.length===1?geometries[0]:mergeGeometries(geometries,false);
    if(!merged)throw new Error('无法组合模型几何，请重新导出三维模型。');
    const isEngOverlay=['Electrical','Plumbing','HVAC'].includes(meta.floorGroup);
    const matKey=`${material.uuid}|${isEngOverlay?'eng':'std'}|${meta.sectionable?clipBandOf(meta.floorGroup):'noclip'}`;
    let mat=materialCache.get(matKey);
    if(!mat){
      mat=material.clone();mat.side=THREE.DoubleSide;
      if(mat.transparent){mat.opacity=.25;mat.depthWrite=false;}
      if(isEngOverlay){mat.depthTest=false;mat.depthWrite=false;}
      materialCache.set(matKey,mat);uniqueMaterials.add(mat);
    }
    const mesh=new THREE.Mesh(merged,mat);mesh.userData={...meta,fixtureIds:[...fixtureIds]};
    if(isEngOverlay){mesh.renderOrder=3;mesh.castShadow=false;mesh.receiveShadow=false;}
    if(!layers[meta.floorGroup]){layers[meta.floorGroup]=new THREE.Group();scene.add(layers[meta.floorGroup]);}
    (part?part.group:layers[meta.floorGroup]).add(mesh);meshes.push(mesh);
    if(geometries.length>1)geometries.forEach(g=>g.dispose());
  }
  scene.updateMatrixWorld(true);
  $('opening').replaceChildren(new Option('选择门窗',''));
  for(const opening of openings.values()){
    const box=new THREE.Box3();
    for(const mesh of meshes)if(mesh.userData.openingId===opening.id)box.expandByObject(mesh);
    opening.center=box.getCenter(new THREE.Vector3());
    if(opening.kind!=='wardrobe')$('opening').append(new Option(opening.label,opening.id));
  }
  $('wardrobe').replaceChildren(...wardrobes.filter(item=>openings.has(item.id)).map(item=>new Option(item.name,item.id)));
  $('wardrobe-controls').disabled=!$('wardrobe').options.length;
  $('drying-controls').disabled=!dryingLift;setDrying(false);
  $('sun-controls').disabled=false;
  $('opening-controls').disabled=false;
  window.HOUSE_MODEL=null;
  ready=true;status.hidden=true;$('render-status').textContent='模型已打开 · 可旋转查看';
  updateVisibility();
  window.houseViewer={
    getState:()=>({ready,mode,room:selectedRoom?.id||null,indoor,cut:$('cut').checked,roof:$('roof').checked,
      engineering:engineeringSelection(),engineeringVisible:Object.fromEntries(engineeringGroups.map(group=>[group,meshes.filter(mesh=>mesh.userData.floorGroup===group&&mesh.visible&&layers[group]?.visible).length])),
      groups:Object.fromEntries(Object.entries(layers).map(([name,g])=>[name,g.visible])),meshes:meshes.length,materials:uniqueMaterials.size,
      decorVisible:new Set(meshes.filter(mesh=>mesh.visible&&layers[mesh.userData.floorGroup]?.visible).flatMap(mesh=>mesh.userData.fixtureIds.filter(id=>id.startsWith('decor-')))).size,
      ceilingsVisible:meshes.filter(mesh=>mesh.userData.interiorCeiling&&mesh.visible&&layers[mesh.userData.floorGroup]?.visible).length,
      sunlight:{enabled:$('sun-enabled').checked,hour:solarHour,playing:solarPlaying,position:sun.position.toArray(),shadows:renderer.shadowMap.enabled,clock:daylightAt(solarHour).clock},
      drying:{ready:!!dryingLift,lowered:dryingLowered,position:dryingLift?.group.position.toArray(),cableScales:dryingCables.map(p=>p.group.scale.y)},
      wardrobeDetail,wardrobes:[...openings.values()].filter(o=>o.kind==='wardrobe').map(o=>({id:o.id,view:o.view||'closed',parts:o.parts.map(p=>({index:p.meta.panelIndex,open:!!p.open,position:p.group.position.toArray(),quaternion:p.group.quaternion.toArray(),visible:p.group.visible})),visibleMeshes:meshes.filter(m=>m.userData.wardrobeId===o.id&&m.visible&&layers[m.userData.floorGroup]?.visible).length})),
      openings:[...openings.values()].filter(o=>o.kind!=='wardrobe').map(o=>({id:o.id,label:o.label,kind:o.kind,motion:o.motion,open:o.open,defaultOpen:o.defaultOpen,parts:o.parts.map(p=>({position:p.group.position.toArray(),quaternion:p.group.quaternion.toArray()}))})),
      camera:camera.position.toArray(),target:controls.target.toArray(),rendererCalls:renderer.info.render.calls}),
  };
}
load().catch(error=>{status.hidden=false;status.classList.add('error');status.textContent=`三维模型打开失败：${error.message}`;console.error(error);});

function animate(now=performance.now()){
  rafId=null;
  const moved=controls.update();
  if(solarPlaying&&now-lastSolarTick>=50){
   solarHour=Math.min(18,solarHour+Math.min((now-lastSolarTick)/1000,.25)*.4);lastSolarTick=now;
   if(solarHour>=18)solarPlaying=false;
   updateDaylight();
  }
  if(dirty||moved){
    dirty=false;
    for(const {room,element} of labels){
      const visible=ready&&$('labels').checked&&!indoor&&viewState(mode).groups.includes({front:'Front',rear1:'Rear1',rear2:'Rear2'}[room.group]);
      if(!visible){element.hidden=true;continue;}
      const [x1,y1,x2,y2]=room.bounds;const point=toWorld((x1+x2)/2,(y1+y2)/2,room.floor+.5).project(camera);
      element.hidden=point.z>1||point.z<0||Math.abs(point.x)>1||Math.abs(point.y)>1;
      element.style.left=`${(point.x+1)*.5*container.clientWidth}px`;element.style.top=`${(1-point.y)*.5*container.clientHeight}px`;
    }
    for(const label of solarLabels){
      const point=label.point.clone().project(camera);label.element.hidden=!solarGroup.visible||point.z<0||point.z>1||Math.abs(point.x)>1||Math.abs(point.y)>1;
      if(!label.element.hidden){label.element.style.left=(point.x+1)*.5*container.clientWidth+'px';label.element.style.top=((1-point.y)*.5*container.clientHeight-24)+'px';}
    }
    const occupied=[];
    for(const label of applianceLabels){
      const point=label.point.clone().project(camera);
      const visible=ready&&$('appliance-labels').checked&&$('furniture').checked&&selectedRoom?.id==='front-0'&&point.z>0&&point.z<1&&Math.abs(point.x)<1&&Math.abs(point.y)<1;
      label.element.hidden=!visible;if(!visible)continue;
      const w=label.element.offsetWidth,h=label.element.offsetHeight;
      let x=Math.max(w/2+8,Math.min(container.clientWidth-w/2-8,(point.x+1)*.5*container.clientWidth));
      let y=(1-point.y)*.5*container.clientHeight;
      for(let i=0;i<applianceLabels.length;i++){
        if(!occupied.some(b=>Math.abs(x-b.x)<(w+b.w)/2+4&&Math.abs(y-b.y)<(h+b.h)/2+3))break;
        y-=h+4;
      }
      y=Math.max(h/2+8,y);occupied.push({x,y,w,h});label.element.style.left=x+'px';label.element.style.top=y+'px';
    }
    const dir=new THREE.Vector3();camera.getWorldDirection(dir);
    $('compass').style.transform=`rotate(${Math.atan2(dir.x,-dir.z)}rad)`;
    renderer.render(scene,camera);
  }
  if(solarPlaying||moved||dirty)scheduleRender();
}
scheduleRender();

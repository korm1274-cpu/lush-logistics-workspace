/* <script id="v75-team-data-sync"> (index.html에서 그대로 옮김) */
(function(){
  const TEAM_API='/api/team-data';
  const KEYS={notices:'lush-v51-notices',todos:'lush-v51-todos',requests:'lush_outbound_requests_v1',productivity:'lush-logistics-productivity-v1',defects:'lush-product-defects-v1',stock:'lush-stock-items-v1',requestsDeleted:'lush_outbound_requests_deleted_v1',noticesDeleted:'lush-v51-notices-deleted',todosDeleted:'lush-v51-todos-deleted'};
  /* 건(id)별로 합치는 목록과 그 '지운 id' 기록 키: 출고 요청·공지·제품 확보 */
  /* 메뉴 설정(Admin > 메뉴 관리) 팀 공유: { menus, groups, updatedAt, by } — 관리자만 바꿀 수 있음(서버에서도 확인) */
  const MENU_CFG_KEY='lush-menu-config-v1',MENU_KEY_LOCAL='lush-logistics-v4-menus',GROUP_KEY_LOCAL='lush-logistics-v4-groups',DELETED_MENU_KEY_LOCAL='lush-menu-deleted-v1';
  function isAdminUser(){try{const u=window.LUSH_AUTH&&window.LUSH_AUTH.user();return !!u&&u.role==='admin'}catch(e){return false}}
  function readMenuCfg(){const v=readLocalObj(MENU_CFG_KEY,null);return v&&Array.isArray(v.menus)?v:null}
  function writeMenuCfgFromLocal(){
    let ms=[],gs=null,del=[];try{ms=JSON.parse(localStorage.getItem(MENU_KEY_LOCAL)||'[]')}catch(e){}try{gs=JSON.parse(localStorage.getItem(GROUP_KEY_LOCAL)||'null')}catch(e){}try{del=JSON.parse(localStorage.getItem(DELETED_MENU_KEY_LOCAL)||'[]');if(!Array.isArray(del))del=[]}catch(e){}
    const u=window.LUSH_AUTH&&window.LUSH_AUTH.user(),prev=readMenuCfg();
    // 한 번만 적용하는 정리 기록(migrations)은 유지 — 관리자가 다시 바꾼 메뉴 표시를 덮어쓰지 않게
    // 삭제한 메뉴 id(deletedMenus)도 함께 공유 — 다른 기기에서 기본 메뉴로 다시 생기지 않게
    localStorage.setItem(MENU_CFG_KEY,JSON.stringify({menus:ms,groups:gs,deletedMenus:del,updatedAt:new Date().toISOString(),by:u&&u.id||'',migrations:(prev&&prev.migrations)||[]}));
  }
  /* 처음 공유할 때 지금 보이는 메뉴가 그대로 유지되도록 권한 칸을 옮겨 담음:
     관리자(leader) = Admin 외 전체, 팀원(editor) = 관리자가 보는 메뉴 전체, 게스트(restricted) = 메인·현황판만 */
  function migrateRoles(list){
    return (list||[]).map(m=>{
      if(!m||m.group==='admin')return m;
      const r=new Set(m.roles||[]);r.add('admin');r.add('leader');r.add('editor');
      if(m.group==='dashboard'||m.group==='statusboard')r.add('restricted');else r.delete('restricted');
      return Object.assign({},m,{roles:['admin','leader','editor','restricted'].filter(x=>r.has(x))});
    });
  }
  function applyMenuCfg(cfg){
    try{
      // 저장 공간이 부족해 저장하지 못해도 이번 화면에는 팀 메뉴 설정을 적용
      const keep=(k,v)=>{try{saveOrKeep(k,v)}catch(e){window.__storageSaveFailed=true}};
      keep(MENU_CFG_KEY,JSON.stringify(cfg));
      keep(MENU_KEY_LOCAL,JSON.stringify(cfg.menus));
      if(cfg.groups)keep(GROUP_KEY_LOCAL,JSON.stringify(cfg.groups));
      if(Array.isArray(cfg.deletedMenus))keep(DELETED_MENU_KEY_LOCAL,JSON.stringify(cfg.deletedMenus.filter(x=>typeof x==='string')));
      try{menus=cfg.menus}catch(e){}
      try{if(cfg.groups)GROUPS=cfg.groups}catch(e){}
      try{if(typeof normalizeMenus==='function')normalizeMenus()}catch(e){}
      try{if(typeof renderNav==='function')renderNav()}catch(e){}
      try{const s=document.getElementById('settings');if(s&&s.classList.contains('active')&&typeof renderAdmin==='function')renderAdmin()}catch(e){}
    }catch(e){}
  }
  /* 팀 공유 메뉴 설정에 한 번만 적용하는 정리(적용한 이름을 cfg.migrations에 남겨, 이후 Admin에서 다시 바꾼 설정은 그대로 둠)
     - issues-defect-only-v1: 대분류 '이슈'는 보이게, 그 안의 오출고·파손·오출고 분석·파손 분석은 숨기고 제품 불량만 보이게
     관리자가 열면 적용 후 서버로 공유, 팀원은 관리자가 공유하기 전까지 이 기기에서만 같은 모양으로 보이게 */
  const MENU_MIGRATIONS=[{id:'issues-defect-only-v1',run:function(cfg){
    (cfg.groups||[]).forEach(function(g){if(g&&g.id==='issues')g.visible=true});
    var hide={'issue-wrong':1,'issue-damage':1,'issue-misship-analysis':1,'issue-damage-insight':1};
    (cfg.menus||[]).forEach(function(m){if(!m)return;if(hide[m.id])m.visible=false;if(m.id==='issue-defect')m.visible=true});
  }}];
  function applyMenuMigrations(){
    try{
      var cfg=readMenuCfg(),local=false;
      if(!cfg){local=true;var ms=[],gs=null;try{ms=JSON.parse(localStorage.getItem(MENU_KEY_LOCAL)||'[]')}catch(e){}try{gs=JSON.parse(localStorage.getItem(GROUP_KEY_LOCAL)||'null')}catch(e){}cfg={menus:ms,groups:gs,migrations:JSON.parse(localStorage.getItem('lush-menu-migrations-local')||'[]')}}
      var done=Array.isArray(cfg.migrations)?cfg.migrations:[],todo=MENU_MIGRATIONS.filter(function(x){return done.indexOf(x.id)<0});
      if(!todo.length)return;
      todo.forEach(function(x){x.run(cfg)});
      var ids=done.concat(todo.map(function(x){return x.id}));
      if(local){origSetItem('lush-menu-migrations-local',JSON.stringify(ids));origSetItem(MENU_KEY_LOCAL,JSON.stringify(cfg.menus));if(cfg.groups)origSetItem(GROUP_KEY_LOCAL,JSON.stringify(cfg.groups));try{menus=cfg.menus;if(cfg.groups)GROUPS=cfg.groups;if(typeof renderNav==='function')renderNav()}catch(e){}return}
      if(isAdminUser()){
        // 관리자: 표시를 남기고 최신 시각으로 저장 → localStorage 저장이 서버 공유(pushTeamData)로 이어짐
        var u=window.LUSH_AUTH&&window.LUSH_AUTH.user();
        cfg.migrations=ids;cfg.updatedAt=new Date().toISOString();cfg.by=u&&u.id||cfg.by||'';
        applyMenuCfg(cfg);localStorage.setItem(MENU_CFG_KEY,JSON.stringify(cfg));
      }else{
        // 팀원: 이 기기에서만 같은 모양으로(공유 설정 시각은 그대로 두어, 관리자가 공유한 설정이 오면 그걸 따름)
        applyMenuCfg(cfg);
      }
    }catch(e){}
  }
  const MERGE_LISTS=[['requests','requestsDeleted'],['notices','noticesDeleted'],['todos','todosDeleted']];
  function readLocal(k){try{const a=JSON.parse(localStorage.getItem(k)||'[]');return Array.isArray(a)?a:[]}catch{return[]}}
  function readLocalObj(k,def){try{const v=JSON.parse(localStorage.getItem(k)||'null');return(v&&typeof v==='object'&&!Array.isArray(v))?v:def}catch{return def}}
  function normalizeProd(v){const d={people:[],entries:{}};if(!v||typeof v!=='object')return d;return{people:Array.isArray(v.people)?v.people:[],entries:(v.entries&&typeof v.entries==='object')?v.entries:{}}}
  function snapshot(){return {notices:readLocal(KEYS.notices),todos:readLocal(KEYS.todos),requests:readLocal(KEYS.requests),productivity:normalizeProd(readLocalObj(KEYS.productivity,{people:[],entries:{}})),defects:readLocal(KEYS.defects),stock:readLocal(KEYS.stock),menuConfig:readMenuCfg()||undefined,requestsDeleted:readLocal(KEYS.requestsDeleted),noticesDeleted:readLocal(KEYS.noticesDeleted),todosDeleted:readLocal(KEYS.todosDeleted)}}
  const LAST_SAVE_KEY='__team_data_last_local_save__';
  /* 서버에 아직 못 올린 변경 표시(새로고침·앱 종료에도 남도록 localStorage에 시각 기록).
     새로고침 후 이 표시가 있으면 서버 내용으로 덮어쓰기 전에 먼저 올림. 10분 넘은 표시는 무시(예전처럼 서버 내용 우선) */
  const PENDING_KEY='lush_team_push_pending_v1',PENDING_MAX_MS=10*60*1000;
  function pendingSince(){try{return Number(localStorage.getItem(PENDING_KEY)||0)}catch(e){return 0}}
  function markPending(){try{origSetItem(PENDING_KEY,String(Date.now()))}catch(e){}}
  // since: 올리기 시작할 때의 표시 시각. 그 뒤에 또 바뀐 게 있으면(표시가 더 최근) 지우지 않음
  function clearPending(since){try{if(!since||pendingSince()<=since)localStorage.removeItem(PENDING_KEY)}catch(e){}}
  function hasFreshPending(){const t=pendingSince();return t>0&&Date.now()-t<PENDING_MAX_MS}
  // 저장 권한이 없어 다시 시도해도 안 되는 경우(게스트·임시 비밀번호 변경 전)
  function noPermission(j){return !!j&&(j.code==='FORBIDDEN'||j.code==='MUST_CHANGE')}
  let pushTimer=null,pulling=false,applyingServer=false;
  function markLocalSave(){try{sessionStorage.setItem(LAST_SAVE_KEY,String(Date.now()))}catch(e){}}
  function recentlySavedLocally(){
    try{
      const t=Number(sessionStorage.getItem(LAST_SAVE_KEY)||0);
      return t&&(Date.now()-t<6000);
    }catch(e){return false}
  }
  /* 받아오기 도중 덮어쓰기 방지: 이 기기에서 바뀔 때마다 localSeq를 올리고, 서버로 올리는 중이면 pushing>0.
     받아온 내용을 적용하기 직전에 둘을 다시 보고, 그사이 바뀌었거나 올리는 중이면 덮어쓰지 않고 잠시 뒤 다시 받음
     (예전엔 받아오는 도중 완료 처리하면 이전 서버 내용이 덮어써 '미완료'로 되살아나고 그대로 서버에 올라감) */
  let localSeq=0,pushing=0,storageWarned=false;
  function warnStorage(){
    if(!window.__storageSaveFailed||storageWarned)return;storageWarned=true;
    // 동기화 알림 띠(showSyncIssue)는 다른 동기화가 성공하면 지워지므로 따로 표시. ×를 누르면 이번 접속 동안 닫힘
    const show=()=>{
      const bar=document.createElement('div'),x=document.createElement('button');
      bar.id='storageIssueBar';bar.setAttribute('role','alert');
      bar.style.cssText='position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:10049;width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;background:#fff8e6;color:#7a4b00;border:1.5px solid #f0cf86;border-radius:12px;padding:10px 40px 10px 14px;font-size:13px;font-weight:700;line-height:1.5;box-shadow:0 8px 24px rgba(20,30,40,.14)';
      bar.textContent='이 브라우저의 저장 공간이 부족합니다. 화면은 볼 수 있지만 이 PC에 저장되지 않는 내용이 있을 수 있으니 담당자에게 알려주세요.';
      x.type='button';x.textContent='×';x.setAttribute('aria-label','닫기');x.style.cssText='position:absolute;right:8px;top:6px;width:28px;height:28px;border:0;background:none;color:inherit;font-size:18px;cursor:pointer';
      x.onclick=()=>bar.remove();bar.appendChild(x);document.body.appendChild(bar);
    };
    if(document.body)show();else document.addEventListener('DOMContentLoaded',show);
  }
  function pushTeamData(){
    localSeq++;
    clearTimeout(pushTimer);
    markLocalSave();
    markPending();
    pushTimer=setTimeout(()=>{pushTimer=null;attemptPush(0)},900);
  }
  /* 저장 직후 앱을 내리거나 화면을 끄면(특히 휴대폰) 0.9초 뒤 올리기 전에 멈춰 저장이 사라질 수 있어,
     화면이 가려지는 순간 기다리던 저장을 바로 올립니다(keepalive: 페이지가 닫혀도 전송 마무리). */
  function flushPendingPush(){
    if(!pushTimer)return;
    clearTimeout(pushTimer);pushTimer=null;
    const body=JSON.stringify(snapshot()),since=pendingSince();
    if(body.length<60000){
      try{pushing++;fetch(TEAM_API,{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).then(r=>r.json()).then(j=>{if(j&&j.success){markLocalSave();window.__teamPushFailed=false;clearPending(since)}}).catch(()=>attemptPush(1)).then(()=>{pushing=Math.max(0,pushing-1)});return}catch(e){pushing=Math.max(0,pushing-1)}
    }
    attemptPush(0);
  }
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushPendingPush()});
  window.addEventListener('pagehide',flushPendingPush);
  // after: 성공(또는 권한 없음으로 포기)한 뒤 할 일(새로고침 후 먼저 올리기 → 끝나면 서버 내용 다시 받기)
  function attemptPush(attempt,after){
    const since=pendingSince();
    pushing++;
    const done=()=>{pushing=Math.max(0,pushing-1)};
    fetch(TEAM_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot())})
      .then(r=>r.json()).then(j=>{
        done();
        if(!j||!j.success){
          console.error('team-data 저장 실패:',j&&j.error);
          if(noPermission(j)){
            clearPending();window.__teamPushFailed=false;
            if(typeof window.toastMsg==='function')window.toastMsg('저장 권한이 없어 서버에 반영되지 않았습니다.');
            if(after)after();
            return;
          }
          retryPush(attempt,after);
        }else{
          markLocalSave();
          window.__teamPushFailed=false;
          clearPending(since);
          if(after)after();
        }
      })
      .catch(err=>{
        done();
        console.error('team-data 저장 실패:',err);
        retryPush(attempt,after);
      });
  }
  function retryPush(attempt,after){
    const delays=[3000,8000,20000];
    if(attempt<delays.length){
      window.__teamPushFailed=true;
      setTimeout(()=>attemptPush(attempt+1,after),delays[attempt]);
    }else{
      window.__teamPushFailed=true;
      if(typeof window.toastMsg==='function')window.toastMsg('공지·할 일·출고 요청 서버 동기화에 실패했습니다. 잠시 후 다시 저장해주세요.');
    }
  }
  async function pullTeamData(silent){
    if(pulling)return;
    /* 새로고침·앱 종료 전에 못 올린 변경이 있으면, 서버 내용으로 덮어쓰기 전에 먼저 올리고 끝나면 다시 받기 */
    if(!pushTimer&&!window.__teamPushFailed&&hasFreshPending()){attemptPush(0,()=>pullTeamData(silent));return}
    if(pendingSince()&&!hasFreshPending())clearPending();
    if(recentlySavedLocally()){setTimeout(()=>pullTeamData(silent),2000);return}
    if(window.__teamPushFailed){return}
    pulling=true;
    const seq0=localSeq;
    try{
      const res=await fetch(TEAM_API);
      const j=await res.json();
      if(!j||!j.success||!j.data){pulling=false;return}
      // 받아오는 사이 이 기기에서 바뀌었거나(완료 처리 등) 아직 올리는 중이면 덮어쓰지 않고 2.5초 뒤 다시 받음
      if(localSeq!==seq0||pushTimer||pushing>0){pulling=false;setTimeout(()=>pullTeamData(silent),2500);return}
      const localProd=normalizeProd(readLocalObj(KEYS.productivity,{people:[],entries:{}}));
      const serverProd=normalizeProd(j.data.productivity);
      const localProdEmpty=localProd.people.length===0&&Object.keys(localProd.entries).length===0;
      const serverProdEmpty=serverProd.people.length===0&&Object.keys(serverProd.entries).length===0;
      if(serverProdEmpty&&!localProdEmpty){
        // 서버에는 아직 생산성 데이터가 없는데 이 기기에는 있는 경우: 예전 데이터를 지우지 않고 서버로 올려줍니다.
        pulling=false;
        pushTeamData();
        return;
      }
      /* 이 기기에만 있고 서버에서 지운 기록도 없는 건(제품 불량·출고 요청·공지·제품 확보)은 지우지 않고,
         서버에서 받은 내용에 붙여 화면에 바로 보여 준 뒤 서버로도 올립니다(서버에서 건별로 합쳐짐).
         (예전에는 이런 건이 있으면 받은 내용을 반영하지 않고 넘어가서, 다른 기기에서 등록한 건이 바로 안 보였음) */
      const sd=Object.assign({},j.data);let needPush=false;
      {const ids=new Set((sd.defects||[]).map(d=>d&&d.id));const lo=readLocal(KEYS.defects).filter(d=>d&&d.id&&!ids.has(d.id));if(lo.length){sd.defects=(sd.defects||[]).concat(lo);needPush=true}}
      {const ids=new Set((sd.stock||[]).map(d=>d&&d.id));const lo=readLocal(KEYS.stock).filter(d=>d&&d.id&&!ids.has(d.id));if(lo.length){sd.stock=(sd.stock||[]).concat(lo);needPush=true}}
      MERGE_LISTS.forEach(([k,dk])=>{
        const ids=new Set((sd[k]||[]).map(r=>r&&r.id)),del=new Set(sd[dk]||[]);
        const lo=readLocal(KEYS[k]).filter(r=>r&&r.id&&!ids.has(r.id)&&!del.has(r.id));
        if(lo.length){sd[k]=(sd[k]||[]).concat(lo);needPush=true}
      });
      /* 메뉴 설정: 서버 것이 더 최신이면 적용 / 서버에 아직 없고 관리자면 지금 메뉴(권한 옮겨 담음)를 처음 공유 */
      {const sc=j.data.menuConfig,lc=readMenuCfg();
        if(sc&&Array.isArray(sc.menus)){if(!lc||String(sc.updatedAt||'')>String(lc.updatedAt||''))applyMenuCfg(sc)}
        else if(isAdminUser()){
          try{const ms=migrateRoles(JSON.parse(localStorage.getItem(MENU_KEY_LOCAL)||'[]'));origSetItem(MENU_KEY_LOCAL,JSON.stringify(ms));try{menus=ms}catch(e){}}catch(e){}
          writeMenuCfgFromLocal();try{if(typeof renderNav==='function')renderNav()}catch(e){}
        }
        applyMenuMigrations();}
      const cur=JSON.stringify(snapshot());
      const incoming=JSON.stringify({notices:sd.notices||[],todos:sd.todos||[],requests:sd.requests||[],productivity:serverProd,defects:sd.defects||[],stock:sd.stock||[],requestsDeleted:sd.requestsDeleted||[],noticesDeleted:sd.noticesDeleted||[],todosDeleted:sd.todosDeleted||[]});
      if(cur!==incoming){
        applyingServer=true;
        try{
        localStorage.setItem(KEYS.notices,JSON.stringify(sd.notices||[]));
        localStorage.setItem(KEYS.todos,JSON.stringify(sd.todos||[]));
        localStorage.setItem(KEYS.requests,JSON.stringify(sd.requests||[]));
        localStorage.setItem(KEYS.productivity,JSON.stringify(serverProd));
        localStorage.setItem(KEYS.defects,JSON.stringify(sd.defects||[]));
        localStorage.setItem(KEYS.stock,JSON.stringify(sd.stock||[]));
        localStorage.setItem(KEYS.requestsDeleted,JSON.stringify(sd.requestsDeleted||[]));
        localStorage.setItem(KEYS.noticesDeleted,JSON.stringify(sd.noticesDeleted||[]));
        localStorage.setItem(KEYS.todosDeleted,JSON.stringify(sd.todosDeleted||[]));
        }finally{applyingServer=false}
        if(needPush)pushTeamData();
        window.renderTodayOutboundRequests?.();
        window.refreshOutboundRequestManager?.();
        window.populatePersonSelect?.();
        window.renderProductivity?.();
        window.renderOutboundBasic?.();
        document.dispatchEvent(new CustomEvent('team-data-updated'));
        if(typeof window.renderOpsDashboard==='function')window.renderOpsDashboard();
      }
    }catch(e){console.error('team-data pull failed',e)}
    warnStorage();
    pulling=false;
  }
  /* 저장 감지는 Storage.prototype.setItem에서(localStorage만):
     예전엔 localStorage.setItem=…로 바꿨는데, 아이폰 사파리 계열은 웹 표준대로 이 대입을 'setItem'이라는 저장 항목으로 처리해
     바꾼 함수가 실행되지 않음 → 휴대폰에서 완료 처리 등이 서버로 올라가지 않고 다음 받아오기 때 미완료로 되살아났음 */
  const protoSetItem=Storage.prototype.setItem;
  const origSetItem=(k,v)=>protoSetItem.call(localStorage,k,v);
  try{if(localStorage.getItem('setItem')!==null)localStorage.removeItem('setItem')}catch(e){}
  /* 저장 공간이 부족해 팀 데이터(공지·요청 등)를 저장하지 못하면 화면이 켜져 있는 동안 메모리에 두고 거기서 읽음
     → 공지가 보이고, 이 기기에서 바꾼 내용도 서버로 올라감. 다시 저장에 성공하면 메모리 값은 버림 */
  const memory=new Map(),TEAM_KEYS=new Set(Object.values(KEYS).concat(MENU_CFG_KEY)),protoGetItem=Storage.prototype.getItem;
  function saveOrKeep(k,v){
    try{origSetItem(k,v);memory.delete(k)}
    catch(e){if(!TEAM_KEYS.has(k))throw e;memory.set(k,String(v));window.__storageSaveFailed=true;warnStorage()}
  }
  Storage.prototype.getItem=function(k){return this===localStorage&&memory.has(k)?memory.get(k):protoGetItem.call(this,k)};
  Storage.prototype.setItem=function(k,v){
    if(this!==localStorage)return protoSetItem.call(this,k,v);
    /* 출고 요청·공지·제품 확보를 이 기기에서 저장할 때(서버에서 받은 내용으로 바꾸는 경우 제외)
       - 지운 건: id를 따로 기록해 서버에 알려 줌 → 서버가 건별로 합칠 때 다시 살아나지 않음
       - 새로 생기거나 내용이 바뀐 건: updatedAt을 지금 시각으로 → 서버가 더 최근 수정본을 고를 수 있음 */
    const ml=!applyingServer&&MERGE_LISTS.find(([lk])=>KEYS[lk]===k);
    if(ml){
      try{
        const dk=KEYS[ml[1]];
        const beforeArr=readLocal(k),beforeMap=new Map(beforeArr.filter(r=>r&&r.id).map(r=>[r.id,r]));
        const strip=r=>{const o=Object.assign({},r);delete o.updatedAt;return JSON.stringify(o)};
        let arr=null;try{const a=JSON.parse(v||'[]');arr=Array.isArray(a)?a:null}catch(e){}
        if(arr){
          const nowMs=Date.now(),now=new Date(nowMs).toISOString();let touched=false;
          /* 기기 시계 차이 보정: 다른 기기(시계가 빠른 PC 등)가 찍은 수정 시각보다 이 기기 '지금'이 이르면
             방금 한 완료 처리가 서버 병합에서 져서 미완료로 되살아남 → 이 기기에서 방금 바꾼 건은
             '지금'과 '바꾸기 전 수정 시각 + 1ms' 중 늦은 값으로 찍음.
             예전 화면에 남은 오래된 목록을 다시 저장하는 경우(수정 시각이 바꾸기 전보다 오래되고 지금과도 먼 건)는 그대로 둠 */
          const ms=s=>{const t=Date.parse(s||'');return isNaN(t)?0:t};
          arr.forEach(r=>{if(!r||!r.id)return;const p=beforeMap.get(r.id);
            if(!p){r.updatedAt=now;touched=true;return}
            if(strip(p)===strip(r))return;
            const fresh=!r.updatedAt||r.updatedAt===p.updatedAt||Math.abs(ms(r.updatedAt)-nowMs)<120000;
            if(!fresh)return;
            const base=Math.max(ms(p.updatedAt),ms(p.createdAt));
            const stamp=base>=nowMs?new Date(base+1).toISOString():now;
            if(r.updatedAt!==stamp){r.updatedAt=stamp;touched=true}
          });
          if(touched)v=JSON.stringify(arr);
          const keep=new Set(arr.map(r=>r&&r.id).filter(Boolean)),removed=[...beforeMap.keys()].filter(id=>!keep.has(id));
          if(removed.length){const del=readLocal(dk);removed.forEach(id=>{if(!del.includes(id))del.push(id)});saveOrKeep(dk,JSON.stringify(del.slice(-2000)))}
        }
      }catch(e){}
    }
    saveOrKeep(k,v);
    // 서버에서 받은 내용을 적용하는 중(applyingServer)에는 다시 올리지 않음(이 기기에만 있던 건은 needPush로 따로 올림)
    if(!applyingServer&&(k===KEYS.notices||k===KEYS.todos||k===KEYS.requests||k===KEYS.productivity||k===KEYS.defects||k===KEYS.stock||k===MENU_CFG_KEY))pushTeamData();
  };
  window.pullTeamData=pullTeamData;
  /* 관리자가 메뉴 관리에서 저장(saveMenus·saveGroups)하면 공유 메뉴 설정도 갱신 → 서버로 */
  ['saveMenus','saveGroups'].forEach(fn=>{const o=window[fn];if(typeof o!=='function')return;window[fn]=function(){const r=o.apply(this,arguments);if(isAdminUser())writeMenuCfgFromLocal();return r}});
  pullTeamData(true);
  /* 화면을 오래 켜 두면(특히 PC) 처음 열 때만 받아서 다른 기기에서 등록한 공지·요청이 안 보이던 문제:
     화면이 보이는 동안 1분마다, 그리고 다른 창/앱을 보다 돌아올 때마다 새로 받음.
     앞서 저장이 실패해 받기가 멈춘 상태면 먼저 저장을 다시 시도(성공하면 다음부터 정상적으로 받음) */
  function refreshWhenVisible(){
    if(document.visibilityState!=='visible')return;
    if(window.__teamPushFailed){if(Date.now()-(window.__lastRetryPush||0)>30000){window.__lastRetryPush=Date.now();attemptPush(0)}return}
    pullTeamData(true);
  }
  setInterval(refreshWhenVisible,60000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshWhenVisible()});
  window.addEventListener('focus',refreshWhenVisible);
})();


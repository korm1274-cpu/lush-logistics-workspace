/* 입고 > 품질리스트 (엑셀 '시험의뢰서' 업로드)
   - 파일: "142차 시험의뢰서.xlsx" — 단품 시트(No.|(PLU)|Lot No.|제조일자|품명/용량(g)|…|입고수량|제품코드|INVOICE|차수)
           GIFT 시트(기프트명|GIFT LOT No.|(PLU)|품명/용량(g)|용도|Lot No.|제조일자|…|차수) — 기프트명이 적힌 줄부터 아래 빈 줄까지가 한 기프트의 구성품
   - 차수: 차수 칸 → '해 당 차 수' 칸 → 파일명 "142차" 순서로 읽음 (같은 차수를 다시 올리면 교체)
   - PLU: 뒤에 붙은 KR은 빼고 숫자만(앞의 0도 뺌: 09214KR → 9214). GIFT는 GIFT LOT 앞자리(65565260914I2401 → 65565)가 기프트 PLU, 그다음 6자리가 제조일자
   - 제품코드·담당자: 데이터 › 업로드의 'PLU 담당자 정보'(제품 마스터 엑셀)에서 PLU로 찾음. 마스터에 없으면 파일의 제품코드(#N/A 제외)
   - 표: PLU | 제품코드 | 제품명 | 담당자 | LOT넘버 | 제조일자 | 입고수량 | 차수 (GIFT는 한 줄, 누르면 구성품 펼침)
   - 저장: /api/team-data?part=quality-lists (차수별), /api/team-data?part=plu-master (마스터 통째로) */
(function(){
  var API='/api/team-data?part=quality-lists',MASTER_API='/api/team-data?part=plu-master';
  var $=function(id){return document.getElementById(id)};
  var batches=[],master=null,kindFilter='',mgrFilter='',busy=false,open={},lastView=null;
  // 담당자 여러 명 선택(Ctrl·Cmd+클릭) — 정책 재설정 2026-12-18(정보보안팀 승인, 문서번호 01): 브라우저 안 목록 거르기·인쇄 제목에 선택 이름 표시만 허용, 복사·엑셀은 선택한 제품 줄만(담당자 이름 없음)
  var mgrSel=[];
  function mgrPass(name){return !mgrSel.length||mgrSel.indexOf(name)>=0}
  function mgrPick(k,multi){if(!k){mgrSel=[]}else if(multi){var i=mgrSel.indexOf(k);if(i>=0)mgrSel.splice(i,1);else mgrSel.push(k)}else{mgrSel=[k]}mgrFilter=mgrSel.join(' · ')}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function fmt(n){return (Number(n)||0).toLocaleString('ko-KR')}
  function toast(m){if(typeof window.toastMsg==='function')window.toastMsg(m);else alert(m)}
  function user(){return window.LUSH_AUTH&&window.LUSH_AUTH.user&&window.LUSH_AUTH.user()}
  function isAdmin(){var u=user();return !!(u&&u.role==='admin')}
  function canEdit(){var u=user();return !!(u&&u.role!=='guest')}
  function xlsx(){return window.ensureXLSX?window.ensureXLSX():Promise.resolve(window.XLSX)}
  // 해석 규칙(PLU 정리·날짜·GIFT LOT·차수)은 js/quality-parse.js — 구글 드라이브 자동 반영(서버)과 같은 코드
  var QP=window.QualityParse,normPlu=QP.normPlu,pad=function(n){return String(n).padStart(2,'0')};
  function headOf(r){return (r||[]).map(function(x){return String(x==null?'':x).replace(/\s+/g,' ').trim()})}
  /* ===== 엑셀 → 품질리스트 ===== */
  function parseQuality(wb,fileName){
    return QP.parseSheets(wb.SheetNames.map(function(sn){return{name:sn,aoa:XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1,defval:'',raw:false})}}),fileName);
  }
  /* ===== 엑셀 → PLU 마스터 (PLU | 제품코드 | … | 제품명 | 물류 담당자 …) ===== */
  function parseMaster(wb){
    var map={},count=0;
    wb.SheetNames.forEach(function(sn){
      var aoa=XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1,defval:'',raw:false});
      var hi=-1,h=null;
      for(var i=0;i<Math.min(15,aoa.length);i++){var x=headOf(aoa[i]);if(x.indexOf('PLU')>=0&&x.indexOf('제품코드')>=0){hi=i;h=x;break}}
      if(hi<0)return;
      var pi=h.indexOf('PLU'),ci=h.indexOf('제품코드'),ni=h.indexOf('제품명'),mi=h.findIndex(function(k){return /담당/.test(k)}),gi=h.indexOf('제품군'),ui=h.indexOf('단위');
      aoa.slice(hi+1).forEach(function(r){
        var k=normPlu(r[pi]);if(!k)return;
        var e=[String(r[ci]||'').trim(),mi>=0?String(r[mi]||'').trim():'',ni>=0?String(r[ni]||'').trim():'',gi>=0?String(r[gi]||'').trim():'',ui>=0?String(r[ui]||'').trim():'']; // [제품코드, 담당자, 제품명, 제품군, 단위(EA/G — 입고 화면용)]
        var list=map[k]||(map[k]=[]);
        if(!list.some(function(x){return x[0]===e[0]&&x[1]===e[1]})){list.push(e);count++}
      });
    });
    return{map:map,count:count};
  }
  function look(plu){var l=master&&master.map&&master.map[plu];return Array.isArray(l)?l:[]}
  function uniq(a){return a.filter(function(x,i){return x&&a.indexOf(x)===i})}
  // 담당자: 마스터 값이 우선, 마스터에 담당자가 없으면 화면에서 수기로 지정한 값(overrides, PLU별·팀 공유)
  var overrides={};
  function infoOf(r){
    var l=look(r.plu);
    var code=uniq(l.map(function(x){return x[0]})).join(' / ')||r.code||'';
    // 정렬 순서 화면에서 제품코드(신규 제품은 PLU)로 지정한 담당이 있으면 그것을 먼저(js/60-product-order.js)
    var PO=window.LushProductOrder,ex=PO&&(PO.extraByCode(code)||PO.extraByCode(r.code)||PO.extraByPlu(r.plu));
    if(ex){if(!code)code=ex.code;if(ex.mgr)return{code:code,mgr:ex.mgr,manual:false}}
    var mgr=uniq(l.map(function(x){return x[1]})).join(' / '),manual=false;
    if(!mgr&&r.plu&&overrides[r.plu]&&overrides[r.plu].mgr){mgr=overrides[r.plu].mgr;manual=true}
    return{code:code,mgr:mgr,manual:manual};
  }
  function mgrOptions(){
    var s={};
    Object.keys((master&&master.map)||{}).forEach(function(k){master.map[k].forEach(function(x){if(x[1])s[x[1]]=1})});
    Object.keys(overrides).forEach(function(k){if(overrides[k].mgr)s[overrides[k].mgr]=1});
    return Object.keys(s).sort();
  }
  // 담당자 칸: 마스터 값은 그대로, 비어 있으면 [+ 담당자 지정], 수기로 정한 값은 '수기' 표시 + 눌러서 변경
  function mgrCell(plu,inf){
    if(inf.mgr&&!inf.manual)return '<td class="ql-mgr">'+esc(inf.mgr)+'</td>';
    if(!plu)return '<td class="ql-mgr ql-nomgr"><span class="ql-dash">-</span></td>';
    if(!canEdit())return inf.mgr?'<td class="ql-mgr">'+esc(inf.mgr)+' <span class="ql-manual">수기</span></td>':'<td class="ql-mgr ql-nomgr"><span class="ql-dash">-</span></td>';
    return inf.mgr?'<td class="ql-mgr"><button type="button" class="ql-mgr-edit" data-ql-mgr-edit="'+esc(plu)+'" title="PLU '+esc(plu)+' 담당자 변경 (수기 지정)">'+esc(inf.mgr)+' <span class="ql-manual">수기</span></button></td>'
      :'<td class="ql-mgr ql-nomgr"><button type="button" class="ql-mgr-add" data-ql-mgr-edit="'+esc(plu)+'" title="PLU '+esc(plu)+' 담당자를 직접 지정">+ 담당자 지정</button></td>';
  }
  function editMgr(btn){
    var plu=btn.getAttribute('data-ql-mgr-edit'),td=btn.closest('td'),cur=(overrides[plu]&&overrides[plu].mgr)||'';
    td.innerHTML='<span class="ql-mgr-form"><input class="ql-mgr-input" list="qlMgrOptions" value="'+esc(cur)+'" placeholder="담당자" aria-label="PLU '+esc(plu)+' 담당자"><button type="button" class="ql-mgr-save">저장</button><button type="button" class="ql-mgr-cancel" title="취소">✕</button></span>';
    var dl=$('qlMgrOptions');if(!dl){dl=document.createElement('datalist');dl.id='qlMgrOptions';document.body.appendChild(dl)}
    dl.innerHTML=mgrOptions().map(function(m){return '<option value="'+esc(m)+'">'}).join('');
    var inp=td.querySelector('input');inp.focus();inp.select();
    var done=false;
    var save=function(){
      if(done)return;done=true;
      var v=inp.value.trim().slice(0,40);
      if(v===cur){render();return}
      fetch(MASTER_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'override',plu:plu,mgr:v})}).then(function(r){return r.json()}).then(function(j){
        if(!j||!j.success){toast((j&&j.error)||'저장하지 못했습니다.');render();return}
        if(v)overrides[plu]={mgr:v,by:(user()||{}).id,at:new Date().toISOString()};else delete overrides[plu];
        toast(v?'PLU '+plu+' 담당자를 '+v+'(으)로 지정했습니다.':'PLU '+plu+' 수기 담당자를 지웠습니다.');
        render();
      }).catch(function(){toast('저장하지 못했습니다.');render()});
    };
    inp.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();save()}else if(e.key==='Escape'){done=true;render()}});
    td.querySelector('.ql-mgr-save').addEventListener('click',save);
    td.querySelector('.ql-mgr-cancel').addEventListener('click',function(){done=true;render()});
  }

  /* ===== 불러오기 ===== */
  function load(){
    return Promise.all([
      fetch(API).then(function(r){return r.json()}),
      fetch(MASTER_API).then(function(r){return r.json()}).catch(function(){return null}),
      window.LushProductOrder?window.LushProductOrder.load().catch(function(){return null}):null // 제품 정렬 순서(js/60-product-order.js)
    ]).then(function(res){
      var j=res[0],m=res[1];
      if(!j||!j.success){toast((j&&j.error)||'품질리스트를 불러오지 못했습니다.');return}
      batches=j.batches||[];master=m&&m.success?m.master:null;overrides=(m&&m.success&&m.overrides)||{};
      renderBatches();render();
    }).catch(function(){toast('품질리스트를 불러오지 못했습니다.')});
  }
  /* 연도: 차수 번호가 2027년부터 해마다 1차로 다시 시작(저장 이름 Q-2027-1 / C-2027-1, 2026년은 Q-142 / C-142) */
  function yearOf(b){return String(b.year||((/^[QC]-(20\d{2})-\d+$/.exec(b.id||'')||[])[1])||'2026')}
  function years(){return uniq(batches.map(yearOf)).sort().reverse()}
  function inYear(){var v=$('qlYear').value;return !v||v==='*'?batches:batches.filter(function(b){return yearOf(b)===v})}
  // 제목·파일 이름용: 여러 해가 있고 한 해를 골랐을 때만 '2027년 '
  function yearText(){var v=$('qlYear').value;return v&&v!=='*'&&years().length>1?v+'년 ':''}
  // 기본 연도: 올해(한국 시간). 올해 자료가 아직 없으면 자료가 있는 가장 최근 연도
  function defaultYear(){var y=new Date(Date.now()+9*3600e3).toISOString().slice(0,4),ys=years();return ys.indexOf(y)>=0?y:ys[0]||''}
  // want: 꼭 고를 연도. 없으면 보던 연도, 그것도 없으면(화면을 새로 열 때) 기본 연도
  function renderYears(want){
    var sel=$('qlYear'),ys=years(),cur=want||sel.value;
    sel.innerHTML=ys.length?ys.map(function(y){return '<option value="'+esc(y)+'">'+esc(y)+'년</option>'}).join('')+(ys.length>1?'<option value="*">전체 연도</option>':''):'<option value="">연도 없음</option>';
    if(cur==='*'?ys.length>1:ys.indexOf(cur)>=0)sel.value=cur;else if(ys.length)sel.value=defaultYear();
  }
  function current(){var v=$('qlBatch').value;return !v||v==='*'?null:batches.find(function(b){return b.id===v})||null}
  function renderBatches(keep){
    var kb=keep&&batches.find(function(b){return b.id===keep});renderYears(kb?yearOf(kb):'');
    var sel=$('qlBatch'),cur=keep||sel.value,list=inYear();
    sel.innerHTML=list.length?list.map(function(b){return '<option value="'+esc(b.id)+'">'+esc(b.label)+'</option>'}).join('')+(list.length>1?'<option value="*">전체 차수 ('+list.length+')</option>':''):'<option value="">차수 없음</option>';
    if(cur&&(cur==='*'?list.length>1:list.some(function(b){return b.id===cur})))sel.value=cur;
    $('qlDelete').hidden=!(isAdmin()&&current());
  }
  function rowsOf(){
    var b=current(),out=[];
    (b?[b]:inYear()).forEach(function(x){(x.rows||[]).forEach(function(r,i){var inf=infoOf(r);out.push(Object.assign({batch:x,key:x.id+'#'+i},r,inf))})});
    return out;
  }
  function masterNote(){
    var el=$('qlMaster');if(!el)return;
    if(!master){el.innerHTML='<b>PLU 담당자 정보 없음</b> · 데이터 › 업로드의 [PLU 담당자 정보]를 올리면 제품코드·담당자가 채워집니다.';el.classList.add('warn');return}
    el.classList.remove('warn');
    el.innerHTML='PLU 담당자 정보: <b>'+esc(master.fileName||'제품 마스터')+'</b> · PLU '+fmt(master.count)+'개 · '+esc(String(master.updatedAt||'').slice(0,10))+' 업데이트';
  }
  function render(){
    if(!$('qlList'))return;
    masterNote();
    var q=($('qlSearch').value||'').trim().toLowerCase();
    var all=rowsOf();
    var match=function(r){return !q||[r.code,r.plu,r.name,r.mgr,r.lot,(r.items||[]).map(function(x){return x.name+' '+x.plu+' '+x.lot}).join(' ')].join(' ').toLowerCase().indexOf(q)>=0};
    var qAll=all.filter(match);
    var mgrName=function(r){return r.mgr||'담당자 없음'};
    var kinds={'':qAll.length,'단품':0,'GIFT':0};qAll.forEach(function(r){kinds[r.kind]++});
    var inKind=qAll.filter(function(r){return !kindFilter||r.kind===kindFilter});
    var mgrs={};inKind.forEach(function(r){var k=mgrName(r);mgrs[k]=(mgrs[k]||0)+1});
    var mgrKeys=Object.keys(mgrs).sort(function(a,b){return (a==='담당자 없음')-(b==='담당자 없음')||mgrs[b]-mgrs[a]||a.localeCompare(b)});
    // 제품 정렬 순서(제품코드 순서표)가 있으면 담당자 탭은 각 담당자 제품이 순서표에서 처음 나오는 순
    var PO=window.LushProductOrder;
    if(PO){var mk2=PO.sortMgrKeys(mgrKeys,inKind,mgrName,function(r){return r.code},mgrs);if(mk2)mgrKeys=mk2}
    mgrSel=mgrSel.filter(function(k){return mgrs[k]});mgrFilter=mgrSel.join(' · ');
    $('qlKinds').innerHTML=[['','전체'],['단품','단품'],['GIFT','GIFT']].map(function(k){return '<button type="button" class="ql-chip'+(kindFilter===k[0]?' on':'')+(kinds[k[0]]?'':' zero')+'" data-ql-kind="'+k[0]+'">'+k[1]+' <em>'+kinds[k[0]]+'</em></button>'}).join('');
    $('qlMgrs').innerHTML='<button type="button" class="ql-chip'+(mgrFilter?'':' on')+'" data-ql-mgr="">전체 담당 <em>'+inKind.length+'</em></button>'+mgrKeys.map(function(k){return '<button type="button" class="ql-chip'+(mgrSel.indexOf(k)>=0?' on':'')+(k==='담당자 없음'?' none':'')+'" data-ql-mgr="'+esc(k)+'" title="Ctrl(맥은 Cmd)+클릭으로 여러 명 선택">'+esc(k)+' <em>'+mgrs[k]+'</em></button>'}).join('');
    var list=inKind.filter(function(r){return mgrPass(mgrName(r))});
    if(PO)list=PO.sortRows(list,function(r){return r.code}); // 순서표에 없는 제품은 맨 아래(GIFT 구성품은 GIFT 줄 아래 그대로)
    var b=current();
    lastView={list:list,batch:b,q:q};
    if($('qlPrintAll'))$('qlPrintAll').hidden=!!mgrFilter; // [전체 인쇄]는 '전체 담당'일 때만
    var qtySum=list.reduce(function(s,r){return s+(Number(r.qty)||0)},0);
    $('qlCount').textContent=fmt(list.length);$('qlQty').textContent=fmt(qtySum);
    $('qlNoMgr').textContent=fmt(list.filter(function(r){return !r.mgr}).length);
    $('qlTitle').textContent='품질리스트'+(b?' · '+b.label:batches.length?' · '+yearText()+'전체 차수':'')+(kindFilter?' · '+kindFilter:'')+(mgrFilter?' · '+mgrFilter:'');
    $('qlMeta').textContent=b?(b.fileName||'')+(b.uploadedAt?' · '+b.uploadedAt.slice(0,10)+' 업로드':''):'';$('qlMeta').hidden=!b;
    if(!batches.length){$('qlList').innerHTML='<p class="ql-empty">'+(canEdit()?'데이터 › 업로드의 [품질리스트 Excel]에서 시험의뢰서 파일을 올려 주세요.':'아직 업로드된 품질리스트가 없습니다.')+'</p>';return}
    if(!list.length){$('qlList').innerHTML='<p class="ql-empty">조건에 맞는 제품이 없습니다.</p>';return}
    var td=function(v,cls){return '<td'+(cls?' class="'+cls+'"':'')+'>'+(v===''||v==null?'<span class="ql-dash">-</span>':esc(v))+'</td>'};
    var body=list.map(function(r){
      var gift=r.kind==='GIFT',isOpen=!!open[r.key];
      var name='<b>'+esc(r.name)+'</b>'+(gift?' <span class="ql-gift">GIFT</span><button type="button" class="ql-toggle" data-ql-open="'+esc(r.key)+'" aria-expanded="'+isOpen+'">구성 '+(r.items||[]).length+'개 '+(isOpen?'▲':'▼')+'</button>':'');
      var main='<tr class="'+(gift?'ql-giftrow':'')+'">'+td(r.plu,'ql-plu')+td(r.code,'ql-code')+'<td class="ql-name">'+name+'</td>'+mgrCell(r.plu,r)+td(r.lot,'ql-lot')+td(r.date,'ql-date')+'<td class="ql-num">'+(r.qty==null?'<span class="ql-dash">-</span>':fmt(r.qty))+'</td>'+td(r.batch.label,'ql-batch')+'</tr>';
      if(!gift||!isOpen)return main;
      return main+(r.items||[]).map(function(x){var inf=infoOf(x);return '<tr class="ql-sub">'+td(x.plu,'ql-plu')+td(inf.code,'ql-code')+'<td class="ql-name"><span class="ql-sub-mark">└</span> '+esc(x.name)+'</td>'+mgrCell(x.plu,inf)+td(x.lot,'ql-lot')+td(x.date,'ql-date')+'<td class="ql-num"><span class="ql-dash">-</span></td>'+td(r.batch.label,'ql-batch')+'</tr>'}).join('');
    }).join('');
    $('qlList').innerHTML='<div class="ql-table-wrap"><table class="ql-table"><thead><tr><th class="ql-plu">PLU</th><th class="ql-code">제품코드</th><th class="ql-name">제품명</th><th class="ql-mgr">담당자</th><th class="ql-lot">LOT넘버</th><th class="ql-date">제조일자</th><th class="ql-num">입고수량</th><th class="ql-batch">차수</th></tr></thead><tbody>'+body+'</tbody>'+
      '<tfoot><tr><td class="ql-plu"></td><td class="ql-code"></td><th class="ql-name">합계 <small>'+fmt(list.length)+'개</small></th><td></td><td></td><td></td><td class="ql-num">'+fmt(qtySum)+'</td><td></td></tr></tfoot></table></div>';
  }

  /* ===== 업로드 ===== */
  function uploadQuality(file,inp){
    if(!file||busy)return;
    busy=true;toast(file.name+' 읽는 중…');
    xlsx().then(function(){return file.arrayBuffer()}).then(function(buf){
      var p=parseQuality(XLSX.read(buf,{type:'array'}),file.name);
      if(!p.rows.length)throw new Error('목록 시트((PLU) 칸이 있는 단품·GIFT 시트)를 찾지 못했습니다.');
      if(!p.batchNo)throw new Error('차수를 찾지 못했습니다. 파일명에 "142차"처럼 차수를 넣어 주세요.');
      var id='Q-'+p.batchNo,label=p.batchNo+'차';
      // 몇 년 차수인지는 서버가 정함(파일에 적힌 연도 → 올린 날짜). 같은 연도·차수가 있으면 바꿀지 물어본 뒤 다시 보냄
      var batch={id:id,batchNo:p.batchNo,year:p.year,label:label,fileName:file.name,rows:p.rows};
      var send=function(replace){return fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save',ask:true,replace:replace,batch:batch})}).then(function(r){return r.json()})};
      return send(false).then(function(s0){
        if(s0&&s0.exists&&!confirm(s0.batch.label+' 품질리스트가 이미 있습니다. 새 파일로 바꿀까요?'))return null;
        return (s0&&s0.exists?send(true):Promise.resolve(s0)).then(function(s){
          if(!s||!s.success)throw new Error((s&&s.error)||'저장하지 못했습니다.');
          var g=p.rows.filter(function(r){return r.kind==='GIFT'}).length;
          toast(s.batch.label+' 품질리스트 반영: 단품 '+fmt(p.rows.length-g)+'건 · GIFT '+fmt(g)+'건');
          return load().then(function(){renderBatches(s.batch.id);render()});
        });
      });
    }).catch(function(e){toast(String((e&&e.message)||e))}).then(function(){busy=false;if(inp)inp.value=''});
  }
  function uploadMaster(file,inp){
    if(!file||busy)return;
    busy=true;toast(file.name+' 읽는 중…');
    xlsx().then(function(){return file.arrayBuffer()}).then(function(buf){
      var p=parseMaster(XLSX.read(buf,{type:'array'}));
      if(!Object.keys(p.map).length)throw new Error('PLU·제품코드 칸이 있는 시트를 찾지 못했습니다.');
      return fetch(MASTER_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save',fileName:file.name,map:p.map})}).then(function(r){return r.json()}).then(function(s){
        if(!s||!s.success)throw new Error((s&&s.error)||'저장하지 못했습니다.');
        toast('PLU 담당자 정보 반영: PLU '+fmt(s.count)+'개');
        return load();
      });
    }).catch(function(e){toast(String((e&&e.message)||e))}).then(function(){busy=false;if(inp)inp.value=''});
  }

  /* ===== 복사 · 엑셀 · 삭제 ===== */
  // 대체출고 복사·엑셀: 담당자 이름은 넣지 않음(담당자 이름 출력 예외는 사내 인쇄물에 한정 — 정책 재설정 2026-11-13·11-27)
  var HEAD=['PLU','제품코드','제품명','LOT넘버','제조일자','입고수량','차수'];
  var QTY_COL=5;
  function flat(v){var out=[];v.list.forEach(function(r){
    out.push([r.plu,r.code,r.kind==='GIFT'?r.name+' (GIFT)':r.name,r.lot,r.date,r.qty==null?'':r.qty,r.batch.label]);
    if(r.kind==='GIFT')(r.items||[]).forEach(function(x){var inf=infoOf(x);out.push([x.plu,inf.code,'└ '+x.name,x.lot,x.date,'',r.batch.label])});
  });return out}
  /* 인쇄(A4 가로): 열은 제품코드 | 제품명 | LOT번호 | 제조일자 | 확인(빈칸, 뺐는지 손으로 체크). GIFT는 GIFT 줄(굵게) 아래에 구성품 줄(└ 들여쓰기, 입고수량 비움)도 함께
     - [인쇄]: 지금 보이는 목록(차수·단품/GIFT·검색·담당자 탭·정렬 순서)
     - [전체 인쇄]: '전체 담당'일 때만 보임. 고른 차수의 모든 제품(검색·단품/GIFT 무시)을 담당자별로 페이지를 나눠서(담당자 탭 순서, '담당자 없음'은 맨 뒤)
     담당자 이름: 정보보안팀 승인에 따른 정책 재설정(2026-11-27)으로 '품질리스트 사내 인쇄물'에 한해 페이지 나눔·페이지 제목 표시만 허용.
     대체출고 복사·엑셀 등 다른 출력에는 넣지 않음 */
  var NO_MGR='담당자 없음';
  function mgrOf(r){return r.mgr||NO_MGR}
  function baseTitle(b){return '품질리스트'+(b?' · '+b.label:inYear().length>1?' · '+yearText()+'전체 차수':'')}
  function printList(){
    var v=lastView;if(!v||!v.list.length){toast('인쇄할 품질리스트가 없습니다.');return}
    var info=fmt(v.list.length)+'개 제품'+(v.q?' · 검색 "'+v.q+'"':'');
    printDoc([{title:baseTitle(v.batch)+(kindFilter?' · '+kindFilter:'')+(mgrFilter?' · '+mgrFilter:''),info:info,list:v.list}]);
  }
  function printAll(){
    var b=current(),all=rowsOf(),PO=window.LushProductOrder;
    if(!all.length){toast('인쇄할 품질리스트가 없습니다.');return}
    if(PO)all=PO.sortRows(all,function(r){return r.code});
    // 담당자 순서: 화면 담당자 탭과 같게(정렬 순서표가 있으면 각 담당자 제품이 처음 나오는 순), '담당자 없음'은 맨 뒤
    var groups={};all.forEach(function(r){var k=mgrOf(r);(groups[k]=groups[k]||[]).push(r)});
    var counts={};Object.keys(groups).forEach(function(k){counts[k]=groups[k].length});
    var keys=Object.keys(groups).sort(function(a,c){return (a===NO_MGR)-(c===NO_MGR)||counts[c]-counts[a]||a.localeCompare(c)});
    if(PO){var k2=PO.sortMgrKeys(keys,all,mgrOf,function(r){return r.code},counts);if(k2)keys=k2}
    keys=keys.filter(function(k){return k!==NO_MGR}).concat(groups[NO_MGR]?[NO_MGR]:[]);
    printDoc(keys.map(function(k){return{title:baseTitle(b)+' · '+k,info:fmt(groups[k].length)+'개 제품',list:groups[k]}}));
  }
  function printDoc(sections){
    var when=' · 인쇄 '+new Date().toLocaleString('ko-KR',{hour12:false});
    var title=sections.length===1?sections[0].title:baseTitle(current())+' · 담당자별';
    var td=function(x,c){return '<td'+(c?' class="'+c+'"':'')+'>'+esc(x==null?'':x)+'</td>'};
    var page=function(s){
      // GIFT 줄 바로 아래에 구성품 줄(제품코드·└ 구성품명·LOT·제조일자, 입고수량 비움) — 담당자 이름은 넣지 않음
      var rows=[];
      s.list.forEach(function(r){
        rows.push({code:r.code,name:r.kind==='GIFT'?r.name+' (GIFT)':r.name,lot:r.lot,date:r.date,qty:r.qty==null||r.qty===''?'':fmt(r.qty),gift:r.kind==='GIFT'});
        if(r.kind==='GIFT')(r.items||[]).forEach(function(x){rows.push({code:infoOf(x).code,name:'└ '+(x.name||''),lot:x.lot,date:x.date,qty:'',sub:true})});
      });
      return '<div class="page"><h1>'+esc(s.title)+'</h1><p class="info">'+esc(s.info+when)+'</p>'+
        '<table><colgroup><col style="width:14%"><col style="width:38%"><col style="width:18%"><col style="width:12%"><col style="width:8%"><col style="width:10%"></colgroup>'+
        '<thead><tr><th>제품코드</th><th>제품명</th><th>LOT번호</th><th>제조일자</th><th>입고수량</th><th>확인</th></tr></thead><tbody>'+
        rows.map(function(r){return '<tr'+(r.gift?' class="g"':r.sub?' class="s"':'')+'>'+td(r.code,'c')+td(r.name,'nm')+td(r.lot,'c')+td(r.date,'d')+td(r.qty,'d')+'<td class="ck"></td></tr>'}).join('')+
        '</tbody></table></div>';
    };
    var html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>'+esc(title)+'</title><style>'+
      '@page{size:A4 landscape;margin:8mm}'+
      '*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}'+
      'html,body{margin:0;background:#fff;color:#111;font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif}'+
      '.page{width:1060px}.page+.page{break-before:page;page-break-before:always}h1{font-size:16px;margin:0 0 4px}p.info{font-size:11px;color:#444;margin:0 0 8px}'+
      'table{width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed}'+
      'thead{display:table-header-group}tr{page-break-inside:avoid;break-inside:avoid}'+
      'th,td{border:1px solid #9a9a9a;padding:5px 7px;vertical-align:middle;word-break:break-all}'+
      'thead th{background:#d9d9d9;font-weight:700;text-align:center;white-space:nowrap}'+
      'td.c,td.d{text-align:center;white-space:nowrap}tr.g td{font-weight:700}tr.s td.nm{padding-left:18px;color:#333}'+
      '</style></head><body>'+sections.map(page).join('')+'</body></html>';
    var old=document.getElementById('qlPrintFrame');if(old)old.remove();
    var fr=document.createElement('iframe');fr.id='qlPrintFrame';fr.setAttribute('aria-hidden','true');fr.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(fr);
    var doc=fr.contentWindow.document;doc.open();doc.write(html);doc.close();
    setTimeout(function(){try{fr.contentWindow.focus();fr.contentWindow.print()}catch(e){toast('인쇄 창을 열지 못했습니다.')}},150);
  }
  /* 대체출고 복사: 제품코드 | 제품명 | 수량(머리글 줄 없음). 수량 = 그 제품코드가 지금 목록에 나온 줄(LOT) 수(품질로 뺄 개수).
     GIFT도 GIFT 줄 수로 셈(구성품 줄은 넣지 않음). 화면 순서대로, 같은 코드는 처음 자리에 한 줄. 코드가 없으면 PLU로 묶음 */
  function altRows(v){
    var groups={},order=[];
    v.list.forEach(function(r){
      var k=r.code?'c:'+r.code:'p:'+(r.plu||r.name);
      if(!groups[k]){groups[k]={code:r.code||'',name:r.kind==='GIFT'?r.name+' (GIFT)':r.name,n:0};order.push(k)}
      groups[k].n++;
    });
    return order.map(function(k){var g=groups[k];return[g.code,g.name,g.n]});
  }
  function copyText(){
    var v=lastView;if(!v||!v.list.length){toast('복사할 품질리스트가 없습니다.');return}
    var clean=function(x){return String(x==null?'':x).replace(/[\t\r\n]+/g,' ').trim()};
    var rows=altRows(v),total=rows.reduce(function(s,r){return s+r[2]},0);
    var text=rows.map(function(r){return r.map(clean).join('\t')}).join('\n');
    var done=function(){toast('대체출고 복사: 제품코드 '+fmt(rows.length)+'개 · 수량 '+fmt(total))};
    var fallback=function(){var ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.cssText='position:fixed;top:-1000px;opacity:0';document.body.appendChild(ta);ta.select();var ok=false;try{ok=document.execCommand('copy')}catch(e){}ta.remove();if(ok)done();else toast('복사하지 못했습니다. 다시 시도해 주세요.')};
    if(navigator.clipboard&&window.isSecureContext)navigator.clipboard.writeText(text).then(done,fallback);else fallback();
  }
  function exportExcel(){
    var v=lastView;if(!v||!v.list.length){toast('내보낼 품질리스트가 없습니다.');return}
    xlsx().then(function(){
      var title=(v.batch?v.batch.label:yearText()+'전체 차수')+' 품질리스트'+(kindFilter?' · '+kindFilter:'')+(v.q?' · 검색 "'+v.q+'"':'');
      var aoa=[[title],HEAD].concat(flat(v).map(function(r){return r.map(function(x,i){return i===QTY_COL&&x!==''?Number(x):x})}));
      var ws=XLSX.utils.aoa_to_sheet(aoa);
      ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:HEAD.length-1}}];
      ws['!cols']=[{wch:9},{wch:12},{wch:44},{wch:18},{wch:12},{wch:10},{wch:8}];
      ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:1,c:0},e:{r:aoa.length-1,c:HEAD.length-1}})};
      var wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'품질리스트');
      var d=new Date(),name='품질리스트_'+(v.batch?v.batch.label:yearText()+'전체차수').replace(/\s+/g,'')+'_'+d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'.xlsx';
      XLSX.writeFile(wb,name);toast(name+' 저장');
    }).catch(function(e){toast('엑셀 내보내기에 실패했습니다. '+((e&&e.message)||''))});
  }
  function remove(){
    var b=current();if(!b)return;
    if(!isAdmin()){toast('차수 삭제는 관리자만 할 수 있습니다.');return}
    if(!confirm(b.label+' 품질리스트를 삭제할까요? (팀 전체에서 사라집니다)'))return;
    fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',id:b.id})}).then(function(r){return r.json()}).then(function(j){
      if(!j||!j.success){toast((j&&j.error)||'삭제하지 못했습니다.');return}
      toast(b.label+' 품질리스트를 삭제했습니다.');load();
    });
  }

  function init(){
    // 업로드 칸(데이터 › 업로드)은 화면과 상관없이 연결
    document.querySelectorAll('.qlUploadFile').forEach(function(inp){inp.addEventListener('change',function(){var f=inp.files&&inp.files[0];if(!f)return;if(!canEdit()){toast('게스트는 업로드할 수 없습니다.');inp.value='';return}uploadQuality(f,inp)})});
    document.querySelectorAll('.pluUploadFile').forEach(function(inp){inp.addEventListener('change',function(){var f=inp.files&&inp.files[0];if(!f)return;if(!canEdit()){toast('게스트는 업로드할 수 없습니다.');inp.value='';return}uploadMaster(f,inp)})});
    var view=$('qualityListView');if(!view)return;
    $('qlBatch').addEventListener('change',function(){$('qlDelete').hidden=!(isAdmin()&&current());render()});
    $('qlYear').addEventListener('change',function(){mgrSel=[];mgrFilter='';renderBatches();render()});
    $('qlSearch').addEventListener('input',render);
    $('qlDelete').addEventListener('click',remove);
    $('qlCopy').addEventListener('click',copyText);
    $('qlExport').addEventListener('click',exportExcel);
    if($('qlPrint'))$('qlPrint').addEventListener('click',printList);
    if($('qlPrintAll'))$('qlPrintAll').addEventListener('click',printAll);
    $('qlKinds').addEventListener('click',function(e){var c=e.target.closest('[data-ql-kind]');if(!c)return;kindFilter=c.getAttribute('data-ql-kind');mgrSel=[];mgrFilter='';render()});
    $('qlMgrs').addEventListener('click',function(e){var c=e.target.closest('[data-ql-mgr]');if(!c)return;mgrPick(c.getAttribute('data-ql-mgr'),e.ctrlKey||e.metaKey);render()});
    $('qlList').addEventListener('click',function(e){var ed=e.target.closest('[data-ql-mgr-edit]');if(ed){editMgr(ed);return}var t=e.target.closest('[data-ql-open]');if(!t)return;var k=t.getAttribute('data-ql-open');open[k]=!open[k];render()});
    // 화면이 새로 열릴 때마다 새로 받기
    var was=false;
    var opened=function(){var on=view.classList.contains('active');if(on&&!was){$('qlYear').value='';load()}was=on};
    new MutationObserver(opened).observe(view,{attributes:true,attributeFilter:['class']});
    opened();
  }
  window.parseQualityList=parseQuality;window.parsePluMaster=parseMaster;window.normQualityPlu=normPlu; // 시험용
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

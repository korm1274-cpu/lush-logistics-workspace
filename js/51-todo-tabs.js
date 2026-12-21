/* 제품 확보 등록·공지 등록: 탭 없이 등록칸 + 목록 한 화면(카드 목록 꾸미기)
   - 제품 확보 목록은 기본 미완료만, [전체]를 누르면 완료 건까지
   - [전체] 보기는 월별로 묶음(입고요청일 기준, 없으면 등록일 · 최근 달이 위 · 달 머리줄을 눌러 접기), 위쪽 월 선택 목록으로 한 달만 보기
   - 화면에 [목록] [등록] 탭(data-td-tab)이 있으면 탭 전환도 지원(지금은 두 화면 모두 탭 없음) */
(function(){
  var $=function(id){return document.getElementById(id)};
  var SETUPS=[
    {view:'todoManagerView',key:'lush-v51-todos',body:'todoMgrBody',add:'todoMgrAdd',cancel:'todoMgrCancel',input:'todoMgrContent',edit:'[data-todo-edit]',filter:true,month:true,count:function(a){return a.filter(function(x){return x&&!x.done}).length},meta:[1,2],decorate:function(tr){var b=tr.querySelector('[data-todo-toggle]');tr.classList.toggle('td-done',!!b&&b.textContent.trim()==='완료');var d=tr.children[1];if(d)d.classList.toggle('td-hide',d.textContent.trim()==='-'||!d.textContent.trim())}},
    {view:'noticeManagerView',key:'lush-v51-notices',body:'noticeMgrBody',add:'noticeMgrAdd',cancel:'noticeMgrCancel',input:'noticeMgrTitle',edit:'[data-notice-edit]',count:function(a){return a.filter(Boolean).length},meta:[1,3]}
  ];
  function setup(s){
    var view=$(s.view);if(!view)return;
    var hasTabs=!!view.querySelector('[data-td-tab]');
    var showAll=false,mo=null,folded={},pickMonth=null; // pickMonth: null=전체 월, ''=날짜 없음, 'YYYY-MM'
    function showTab(t){
      if(!hasTabs)return;
      view.querySelectorAll('[data-td-tab]').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-td-tab')===t)});
      view.querySelectorAll('[data-td-pane]').forEach(function(p){p.hidden=p.getAttribute('data-td-pane')!==t});
      if(t==='form')setTimeout(function(){var c=$(s.input);if(c)c.focus()},30);
    }
    // 카드 목록 꾸미기: 날짜·작성자 칸은 작은 칩, 완료된 제품 확보 건은 흐리게(기본 보기에서는 숨김)
    function decorate(){
      var body=$(s.body);if(!body)return;
      if(mo)mo.disconnect(); // 아래 줄 재배치가 다시 decorate를 부르지 않게
      body.querySelectorAll(':scope>tr.td-month').forEach(function(tr){tr.remove()});
      var shown=0,rows=0,list=[];
      body.querySelectorAll(':scope>tr').forEach(function(tr){
        if(tr.querySelector('td[colspan]'))return;
        rows++;
        if(!tr.hasAttribute('data-td-i'))tr.setAttribute('data-td-i',String(list.length)); // 원래(정렬된) 순서 기억
        list.push(tr);
        (s.meta||[]).forEach(function(i){var td=tr.children[i-1];if(td)td.classList.add('td-meta')});
        if(s.decorate)s.decorate(tr);
        if(s.filter){var hide=!showAll&&tr.classList.contains('td-done');tr.classList.toggle('td-filtered',hide);if(!hide)shown++}
      });
      if(s.month){var ms=monthSel();if(ms)ms.hidden=!showAll||!list.length;if(list.length)monthGroup(body,list)}
      if(s.filter){var none=view.querySelector('.td-none');if(none)none.hidden=!(rows&&!shown)}
      if(mo)mo.observe(body,{childList:true});
    }
    // [전체] 보기: 월별로 묶기(입고요청일 기준, 없으면 등록일). 최근 달이 위, 달 안에서는 원래 정렬 그대로
    function monthKey(tr){
      var m=/^(\d{4})[-.\/](\d{1,2})/.exec((tr.children[1]&&tr.children[1].textContent||'').trim())||/^(\d{4})[-.\/](\d{1,2})/.exec((tr.children[0]&&tr.children[0].textContent||'').trim());
      return m?m[1]+'-'+('0'+m[2]).slice(-2):'';
    }
    function monthGroup(body,list){
      list.sort(function(a,b){return Number(a.getAttribute('data-td-i'))-Number(b.getAttribute('data-td-i'))});
      list.forEach(function(tr){tr.classList.remove('td-mfold','td-mout')});
      if(!showAll){list.forEach(function(tr){body.appendChild(tr)});return}
      var groups={},keys=[];
      list.forEach(function(tr){var k=monthKey(tr);if(!groups[k]){groups[k]=[];keys.push(k)}groups[k].push(tr)});
      keys.sort(function(a,b){return !a?1:!b?-1:a<b?1:a>b?-1:0});
      // 위쪽 월 선택 목록: 실제 있는 달만, 고른 달이 없어지면 '전체 월'로
      if(pickMonth!==null&&!groups.hasOwnProperty(pickMonth))pickMonth=null;
      var ms=monthSel();
      if(ms){
        ms.innerHTML='';
        var o0=document.createElement('option');o0.value='*';o0.textContent='전체 월 ('+list.length+')';ms.appendChild(o0);
        keys.forEach(function(k){var o=document.createElement('option');o.value=k||'none';o.textContent=monthLabel(k)+' ('+groups[k].length+')';ms.appendChild(o)});
        ms.value=pickMonth===null?'*':(pickMonth||'none');
      }
      keys.forEach(function(k){
        var g=groups[k],done=g.filter(function(tr){return tr.classList.contains('td-done')}).length,fold=!!folded[k],out=pickMonth!==null&&k!==pickMonth;
        var h=document.createElement('tr');h.className='td-month'+(fold?' fold':'')+(out?' td-mout':'');h.setAttribute('data-td-month',k);
        var td=document.createElement('td');
        td.textContent=(fold?'▸ ':'▾ ')+monthLabel(k)+' · '+g.length+'건 (완료 '+done+(g.length-done?' · 미완료 '+(g.length-done):'')+')';
        h.title='눌러서 이 달 접기·펼치기';h.appendChild(td);body.appendChild(h);
        g.forEach(function(tr){tr.classList.toggle('td-mfold',fold);tr.classList.toggle('td-mout',out);body.appendChild(tr)});
      });
    }
    function monthLabel(k){return k?k.slice(0,4)+'년 '+Number(k.slice(5))+'월':'날짜 없음'}
    // 월 선택 목록: [미완료][전체] 버튼 왼쪽에 한 번만 만들기([전체] 보기에서만 보임)
    function monthSel(){
      var ms=view.querySelector('.td-month-pick');if(ms)return ms;
      var f=view.querySelector('.td-filter');if(!f||!f.parentNode)return null;
      var wrap=document.createElement('div');wrap.className='td-tools';
      f.parentNode.insertBefore(wrap,f);
      ms=document.createElement('select');ms.className='td-month-pick';ms.setAttribute('aria-label','월 선택');ms.hidden=true;
      ms.addEventListener('change',function(){var v=ms.value;pickMonth=v==='*'?null:v==='none'?'':v;decorate()});
      wrap.appendChild(ms);wrap.appendChild(f);
      return ms;
    }
    function count(){
      var el=view.querySelector('.td-count');if(!el)return;
      var a=[];try{a=JSON.parse(localStorage.getItem(s.key)||'[]')}catch(e){}
      var n=Array.isArray(a)?s.count(a):0;
      el.textContent=n?String(n):'';
    }
    view.querySelectorAll('[data-td-tab]').forEach(function(b){b.addEventListener('click',function(){
      var t=b.getAttribute('data-td-tab');
      // 수정 중에 목록으로 나가면 수정 취소
      if(t==='list'){var c=$(s.cancel);if(c&&!c.hidden)c.click()}
      showTab(t);
    })});
    view.querySelectorAll('[data-td-filter]').forEach(function(b){b.addEventListener('click',function(){
      showAll=b.getAttribute('data-td-filter')==='all';
      view.querySelectorAll('[data-td-filter]').forEach(function(x){x.classList.toggle('on',x===b)});
      decorate();
    })});
    var body=$(s.body);
    if(body){
      body.addEventListener('click',function(e){if(e.target.closest(s.edit))showTab('form')});
      body.addEventListener('click',function(e){var h=e.target.closest('tr.td-month');if(!h)return;var k=h.getAttribute('data-td-month');folded[k]=!folded[k];decorate()});
      mo=new MutationObserver(function(){count();decorate()});mo.observe(body,{childList:true});
    }
    var add=$(s.add);
    if(add)add.addEventListener('click',function(){setTimeout(function(){var c=$(s.input);if(c&&!c.value.trim())showTab('list')},0)});
    var cancel=$(s.cancel);
    if(cancel)cancel.addEventListener('click',function(){showTab('list')});
    count();decorate();
  }
  function init(){SETUPS.forEach(setup)}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

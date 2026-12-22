/* FH EMPIRE — additive host balance checks and actual recovery.
   No writes to existing sending, rewards, settlements or sales tables. */
(() => {
  'use strict';
  const CHECKS='fh_sending_balance_checks', RECOVERY='fh_sending_balance_recovery';
  const DAY=86400000, n=v=>Number(v||0), sum=(rows,fn)=>rows.reduce((s,r)=>s+fn(r),0);
  const date=v=>String(v||'').slice(0,10);
  const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const shift=(d,days)=>new Date(Date.parse(d+'T00:00:00Z')+days*DAY).toISOString().slice(0,10);
  const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d+'T00:00:00Z'));
  const same=(r,id)=>String(r.host_poppo_id)===String(id);
  const points=n=>n==null?'—':Math.round(n).toLocaleString('en-US');
  const money=n=>n==null?'—':Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const LEVELS=[
    [50000000,480000,'S'],[22000000,280000,'A'],[10000000,150000,'B'],
    [7000000,120000,'C'],[4000000,84000,'D'],[2000000,54000,'E'],
    [1200000,36000,'F'],[900000,27000,'G'],[300000,10000,'H'],[150000,6000,'I']
  ];
  function parsePoints(raw, optional=false) {
    const value=String(raw??'').trim().replace(/,/g,'');
    if(!value) {if(optional)return 0;throw Error('Enter actual whole points.');}
    if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('Enter valid whole points or coins.');
    return Number(value);
  }
  function parseCash(raw) {
    const value=String(raw??'').trim().replace(/,/g,'');
    if(!value)return 0;
    if(!/^\d+(\.\d{1,2})?$/.test(value)||Number(value)>999999999999.99)throw Error('Enter a valid amount (up to two decimals).');
    return Number(value);
  }
  function dayData(data,id,d) {
    const start=shift(d,-6), between=t=>t>=start&&t<=d;
    const paid=data.paid.filter(r=>same(r,id)), gifts=data.gifts.filter(r=>same(r,id));
    const rolling=Math.round(sum(paid.filter(r=>between(date(r.sending_date))),r=>n(r.sending)*.7))+
      sum(gifts.filter(r=>between(date(r.gift_date))),r=>n(r.received_points));
    const level=LEVELS.find(r=>rolling>=r[0]);
    const live=level?.[1]||1000, party=rolling>=150000?1600:800;
    return {paid:Math.round(sum(paid.filter(r=>date(r.sending_date)===d),r=>n(r.sending)*.7)),
      gifts:sum(gifts.filter(r=>date(r.gift_date)===d),r=>n(r.received_points)),
      withdrawn:sum(data.recovery.filter(r=>same(r,id)&&date(r.entry_date)===d),r=>n(r.gross_points)),
      rolling,live,party,reward:live+party,level:level?.[2]||'Below I'};
  }
  function latest(data,id) {
    const rows=data.checks.filter(r=>same(r,id));
    const parent=new Set(rows.map(r=>r.previous_check_id).filter(Boolean));
    const terminal=rows.filter(r=>!parent.has(r.id));
    if(terminal.length>1)throw Error('Multiple balance histories found. Refresh before recording.');
    return terminal[0]||null;
  }
  function estimate(data,id,d=today()) {
    const anchor=latest(data,id), current=dayData(data,id,d);
    if(!anchor)return{anchor,current,estimated:null,paid:0,gifts:0,withdrawn:0,reward:0,confirmed:false};
    if(anchor.balance_date>d)throw Error('Balance check date is in the future.');
    const span=Math.round((Date.parse(d)-Date.parse(anchor.balance_date))/DAY);
    if(span>730)throw Error('Balance history exceeds two years. Contact admin before making a new check.');
    let paid=0,gifts=0,withdrawn=0,reward=0;
    for(let day=anchor.balance_date;day<=d;day=shift(day,1)){
      const val=day===d?current:dayData(data,id,day);
      paid+=val.paid;gifts+=val.gifts;withdrawn+=val.withdrawn;reward+=val.reward;
      if(day===anchor.balance_date){
        paid-=n(anchor.day_paid_points);gifts-=n(anchor.day_gift_points);
        withdrawn-=n(anchor.day_withdrawn_points);reward-=val.reward;
      }
    }
    const estimated=n(anchor.actual_points)+paid+gifts-withdrawn+reward;
    return{anchor,current,estimated,paid,gifts,withdrawn,reward,
      confirmed:anchor.balance_date===d&&paid===0&&gifts===0&&withdrawn===0&&reward===0};
  }
  function checkPayload(data,id,actual,notes,d,uuid) {
    const e=estimate(data,id,d);
    if(!Number.isSafeInteger(actual)||actual<0)throw Error('Invalid actual points.');
    return{id:uuid,host_poppo_id:id,previous_check_id:e.anchor?.id||null,balance_date:d,actual_points:actual,
      estimated_points:e.estimated,day_paid_points:e.current.paid,day_gift_points:e.current.gifts,
      day_withdrawn_points:e.current.withdrawn,day_expected_reward:e.current.reward,
      paid_since:e.anchor?e.paid:null,gift_since:e.anchor?e.gifts:null,withdrawn_since:e.anchor?e.withdrawn:null,
      expected_reward_since:e.anchor?e.reward:null,
      inferred_reward:e.anchor?actual-n(e.anchor.actual_points)-e.paid-e.gifts+e.withdrawn:null,
      difference_points:e.anchor?actual-e.estimated:null,notes};
  }
  // FH-REWARD-TRACE-V1: explain possible missing reward hours without changing the ledger.
  function rewardHours(reward) {
    if(reward===1800)return [{kind:'live',rate:1000,hours:1},{kind:'party',rate:800,hours:1}];
    if(reward===800)return [{kind:'party',rate:800,hours:1}];
    const level=LEVELS.find(r=>r[1]+1600===reward);
    if(!level)return null;
    const hours=['S','A'].includes(level[2])?4:['H','I'].includes(level[2])?2:3;
    return [{kind:'live',rate:level[1]/hours,hours},{kind:'party',rate:800,hours:2}];
  }
  function rewardTrace(data,id,prior,endDate,endReward,expectedSince,difference) {
    if(difference==null)return null;
    if(difference===0)return {title:'Balance matches estimate',lines:[]};
    if(difference>0)return {title:'Extra points: +'+points(difference),lines:['Not necessarily a reward; check other credits or adjustments.']};
    const missing=-difference;
    const title='Shortfall: '+points(missing)+' pts ($'+money(missing/10000)+')';
    const unknown=message=>({title,lines:[message]});
    if(!prior||!validDate(prior.balance_date)||!validDate(endDate)||prior.balance_date>=endDate)
      return unknown('No full-day reward interval since the previous check. Check same-day claims and other balance changes.');
    const span=Math.round((Date.parse(endDate)-Date.parse(prior.balance_date))/DAY);
    if(span>7)return unknown('Check spans more than 7 days; individual reward hours cannot be reliably traced.');
    const groups=new Map();let total=0;
    for(let d=shift(prior.balance_date,1);d<=endDate;d=shift(d,1)){
      const amount=d===endDate?Number(endReward):dayData(data,id,d).reward;
      const tasks=rewardHours(amount);
      if(!tasks)return unknown('Reward level could not be identified from the saved calculation.');
      total+=amount;
      for(const t of tasks){
        const k=t.kind+':'+t.rate;
        const group=groups.get(k)||{...t,hours:0};group.hours+=t.hours;groups.set(k,group);
      }
    }
    if(total!==Number(expectedSince))return unknown('Reward estimates changed since the last check. An exact missing-hours breakdown is not reliable.');
    if(missing>total)return unknown('Shortfall exceeds the expected rewards. Check gifts, withdrawals and other adjustments.');
    const list=[...groups.values()].sort((a,b)=>b.rate-a.rate),matches=[];
    const capacity=Array(list.length+1).fill(0);
    for(let i=list.length-1;i>=0;i--)capacity[i]=capacity[i+1]+list[i].rate*list[i].hours;
    let budget=20000,limited=false;
    function search(i,left,parts){
      if(--budget<0||matches.length>=5){limited=true;return;}
      if(left<0||left>capacity[i])return;
      if(i===list.length){if(left===0)matches.push(parts.join(' + '));return;}
      const t=list[i];
      for(let h=Math.min(t.hours,Math.floor(left/t.rate));h>=0;h--){
        if(limited)break;
        search(i+1,left-h*t.rate,h?[...parts,h+' hour'+(h===1?'':'s')+' '+t.kind+' ('+points(h*t.rate)+' pts)']:parts);
      }
    }
    search(0,missing,[]);
    if(!matches.length)return unknown(limited?'No exact match found within the search limit.':'No exact reward-hour match. Check other credits, withdrawals or adjustments.');
    return {title,lines:['Possible missed / pending reward'+(matches.length>1?' combinations':':'),
      ...matches.map(v=>v+' missing'),...(limited?['Additional combinations may exist.']:[]),
      'Based on expected full-day rewards, not proof of missed tasks.'+(span>1?' Multiple dates are included.':'')]};
  }
  function traceSaved(data,id,record){
    if(!record||!record.previous_check_id||record.difference_points==null)return null;
    const prior=data.checks.find(r=>same(r,id)&&r.id===record.previous_check_id);
    return rewardTrace(data,id,prior,record.balance_date,record.day_expected_reward,
      record.expected_reward_since,Number(record.difference_points));
  }
  function summary(data,ids,from,to){
    const allowed=new Set(ids.map(String)), includes=(r,key)=>allowed.has(String(r.host_poppo_id))&&date(r[key])>=from&&date(r[key])<=to;
    const paid=data.paid.filter(r=>includes(r,'sending_date'));
    const recovery=data.recovery.filter(r=>includes(r,'entry_date'));
    const checks=data.checks.filter(r=>includes(r,'balance_date')&&r.inferred_reward!=null);
    const knownCost=paid.every(r=>r.purchase_cost!==null&&r.purchase_cost!==''&&Number.isFinite(Number(r.purchase_cost))&&n(r.purchase_cost)>=0);
    const cost=knownCost?sum(paid,r=>n(r.purchase_cost)):null;
    const cash=sum(recovery,r=>n(r.recovered_pkr)), expense=sum(recovery,r=>n(r.other_cost_pkr));
    return{sending:sum(paid,r=>n(r.sending)),paidPoints:Math.round(sum(paid,r=>n(r.sending)*.7)),
      gifts:sum(data.gifts.filter(r=>includes(r,'gift_date')),r=>n(r.received_points)),
      inferred:sum(checks,r=>n(r.inferred_reward)),difference:sum(checks,r=>n(r.difference_points)),
      gross:sum(recovery,r=>n(r.gross_points)),usd:sum(recovery,r=>n(r.net_usd)),coins:sum(recovery,r=>n(r.recovered_coins)),
      cash,expense,cost,net:cost==null?null:Math.round((cash-cost-expense)*100)/100,checks:checks.length};
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={dayData,estimate,checkPayload,summary,parsePoints,parseCash,latest,rewardTrace,traceSaved,rewardHours};
  if(typeof document==='undefined')return;
  const state={data:null,request:null,error:'',loaded:0,pending:new Map()};
  const cards=new Map();
  const el=(tag,text,css)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;if(css)node.style.cssText=css;return node;};
  const subdued='color:#aaa;font-size:12px;line-height:1.45;';
  const boxCss='background:#191919;border:1px solid #544622;border-radius:10px;padding:12px;margin-bottom:12px;text-align:left;font-size:13px;color:#eee;';
  const button=(text,fn,primary=false)=>{const b=el('button',text,'border:1px solid #766025;border-radius:7px;padding:9px 10px;cursor:pointer;width:auto;background:'+(primary?'#e8bf34;color:#131313':'#272315;color:#f4d471')+';font-weight:700;font-size:12px;');b.type='button';b.addEventListener('click',fn);return b;};
  const row=(parent,label,value,color)=>{const line=el('div',null,'display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #343028;padding:7px 0;align-items:center;');line.append(el('span',label,'color:#bbb;min-width:0;'),el('strong',value,'text-align:right;overflow-wrap:anywhere;color:'+(color||'#fff')+';'));parent.append(line);};
  function renderTrace(parent,trace){
    parent.replaceChildren();
    if(!trace){parent.hidden=true;return;}
    parent.hidden=false;
    parent.append(el('strong',trace.title,'display:block;color:'+(trace.title.startsWith('Shortfall')?'#ffad91':'#8edfa9')+';font-size:13px;'));
    for(const line of trace.lines)parent.append(el('div',line,'color:#e3d4b4;font-size:12px;line-height:1.55;margin-top:3px;overflow-wrap:anywhere;'));
  }
  function heading(parent,text){parent.append(el('h3',text,'color:#f2cf5c;font-size:15px;margin:0 0 10px;'));}
  function input(parent,label,{type='text',mode='numeric',placeholder='',value='',id}={}){
    const wrap=el('label',label,'display:block;color:#ccc;font-size:12px;margin:8px 0;');
    const field=el('input',null,'display:block;width:100%;box-sizing:border-box;background:#101010;color:#fff;border:1px solid #55503a;border-radius:7px;padding:10px;margin-top:4px;font:inherit;');
    field.type=type;field.inputMode=mode;field.placeholder=placeholder;field.value=value;if(id)field.id=id;
    if(mode==='numeric'&&type==='text')field.addEventListener('input',()=>{
      const old=field.value;if(!/^[\d,]*$/.test(old))return;
      const count=old.slice(0,field.selectionStart??old.length).replace(/\D/g,'').length;
      const next=old.replace(/,/g,'').replace(/\B(?=(\d{3})+(?!\d))/g,',');
      if(next!==old){field.value=next;let i=0,c=0;while(i<next.length&&c<count){if(/\d/.test(next[i]))c++;i++;}try{field.setSelectionRange(i,i);}catch{}}
    });
    wrap.append(field);parent.append(wrap);return field;
  }
  async function rows(table,select,order) {
    const out=[];let offset=0;
    for(;;){
      const query=new URLSearchParams({select,order,limit:'500',offset:String(offset)});
      const page=await fhSendingRequest(table+'?'+query,{method:'GET'});
      if(!Array.isArray(page))throw Error('Invalid '+table+' response.');
      if(!page.length)return out;
      out.push(...page);offset+=page.length;
      if(offset>100000)throw Error('Too many records to load safely.');
    }
  }
  async function refresh() {
    if(state.request)return state.request;
    state.request=(async()=>{
      try{
        const [paid,gifts,checks,recovery,hosts]=await Promise.all([
          rows('fh_sending_records','local_record_id,host_poppo_id,sending_date,sending,purchase_cost','sending_date.asc,local_record_id.asc'),
          rows('fh_external_gifts','id,host_poppo_id,gift_date,received_points','gift_date.asc,id.asc'),
          rows(CHECKS,'*','checked_at.asc,id.asc'),rows(RECOVERY,'*','created_at.asc,id.asc'),
          fhLoadHosts()
        ]);
        if(paid.some(r=>r.sending==null||!Number.isFinite(Number(r.sending))||n(r.sending)<0)||gifts.some(r=>r.received_points==null||!Number.isFinite(Number(r.received_points))||n(r.received_points)<0))
          throw Error('Invalid sending/gift points in saved records.');
        state.data={paid,gifts,checks,recovery,hosts};state.loaded=Date.now();state.error='';
        return state.data;
      }catch(e){state.error=e.message;throw e;}
      finally{state.request=null;refreshCards();}
    })();
    return state.request;
  }
  function cardContent(host,target) {
    target.replaceChildren();
    if(state.error){target.append(el('span','Balance unavailable','color:#f6a09c;'));return;}
    if(!state.data){target.append(el('span','Loading balance…',subdued));return;}
    try{
      const e=estimate(state.data,host.id);
      if(!e.anchor){target.append(el('span','Set opening balance','color:#ebc45c;'));return;}
      target.append(el('div',(e.confirmed?'Actual balance: ':'Est. balance: ')+points(e.estimated)+' pts · $'+money(e.estimated/10000),'color:'+(e.confirmed?'#8edfa9':'#f5d56d')+';font-size:13px;font-weight:700;overflow-wrap:anywhere;'),
        el('div',e.confirmed?'✓ Confirmed today':'● Check pending','font-size:11px;margin-top:3px;color:'+(e.confirmed?'#82dca5':'#e8be69')+';'));
    }catch(e){target.append(el('span',e.message,'color:#f6a09c;'));}
  }
  function refreshCards(){
    for(const [id,{host,target}] of cards){
      if(!target.isConnected){cards.delete(id);continue;}
      cardContent(host,target);
    }
  }
  function decorateCard(host,info) {
    if(!['salarybase','halfhalf'].includes(host.type))return;
    const target=el('div',null,'margin-top:7px;padding-top:7px;border-top:1px solid #443b20;font-size:11px;');
    info.append(target);cards.set(String(host.id),{host,target});cardContent(host,target);
  }
  function fingerprint(e){return JSON.stringify([e.anchor?.id||null,e.estimated,e.current.paid,e.current.gifts,e.current.withdrawn,e.current.reward,e.paid,e.gifts,e.withdrawn,e.reward]);}
  async function insert(table,payload){
    const result=await fhSendingRequest(table,{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(payload)});
    if(!Array.isArray(result)||result.length!==1||result[0].id!==payload.id)throw Error('Save could not be verified. Refresh before retrying.');
    return result[0];
  }
  // Keep the id of an uncertain write so retries cannot silently double-post.
  async function saveOnce(key,table,payload){
    const prior=state.pending.get(key);
    if(prior){
      const fresh=await refresh(), list=table===CHECKS?fresh.checks:fresh.recovery;
      const found=list.find(r=>r.id===prior.id);
      if(found){
        state.pending.delete(key);
        throw Error('Previous save is already in the ledger. Refresh and review it before submitting another.');
      }
      if(JSON.stringify({...payload,id:prior.id})!==JSON.stringify(prior)&&
        !window.confirm('Previous save was not found. Retry using the same transaction ID with the new values?'))throw Error('Previous save uncertain. Refresh before recording another transaction.');
      payload.id=prior.id;
    }
    state.pending.set(key,payload);
    try{
      const saved=await insert(table,payload);
      state.pending.delete(key);return saved;
    }catch(e){
      try{
        const fresh=await refresh(), list=table===CHECKS?fresh.checks:fresh.recovery;
        const found=list.find(r=>r.id===payload.id);
        if(found){state.pending.delete(key);return found;}
      }catch{}
      throw e;
    }
  }
  function getUuid(){return crypto.randomUUID();}
  function addSummary(parent,report) {
    row(parent,'Paid sending',points(report.sending)+' coins');
    row(parent,'Paid receiving',points(report.paidPoints)+' pts');
    row(parent,'External gifts',points(report.gifts)+' pts');
    row(parent,'Inferred reward / other changes',points(report.inferred)+' pts');
    row(parent,'Difference from estimate',points(report.difference)+' pts');
    row(parent,'Withdrawn points',points(report.gross));
    row(parent,'Net withdrawal', '$'+money(report.usd));
    row(parent,'Recovered coins',points(report.coins));
    row(parent,'Cash recovered','Rs '+money(report.cash),'#88dfa6');
    row(parent,'Sending purchase cost','Rs '+money(report.cost));
    row(parent,'Other actual costs / payouts','Rs '+money(report.expense));
    row(parent,'Net cash result','Rs '+money(report.net),report.net==null?'#aaa':report.net>=0?'#88dfa6':'#ff9292');
    parent.append(el('p','Only actual entered cash and costs are counted. Unsold coins and estimated rewards are not cash; final profit requires all related recoveries and costs in this period.',subdued));
  }
  function decoratePopup(host,modal,rewards){
    if(!['salarybase','halfhalf'].includes(host.type))return;
    const launch=button('Daily Balance & Recovery',()=>openBalancePopup(host,launch),true);
    launch.style.cssText+='width:100%;margin:0 0 12px;padding:12px;';
    modal.insertBefore(launch,rewards);
  }

  function openBalancePopup(host,launch){
    if(document.getElementById('fhBalanceTrackerDialog'))return;

    const dialog=el('dialog',null,'box-sizing:border-box;width:calc(100% - 28px);max-width:650px;max-height:88vh;background:#171717;color:#eee;border:1px solid #806c34;border-radius:15px;padding:15px;overflow:auto;color-scheme:dark;');

    dialog.id='fhBalanceTrackerDialog';
dialog.style.cssText+='position:fixed;top:50%;left:50%;right:auto;bottom:auto;transform:translate(-50%,-50%);margin:0;';
    dialog.setAttribute('aria-label','Daily Balance & Recovery');

    const top=el('div',null,'display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 12px;');

    top.append(
      el('strong',host.name||String(host.id),'color:#f2cf5c;font-size:16px;overflow-wrap:anywhere;'),
      button('Close',()=>dialog.close())
    );

    dialog.append(top);

    const id=String(host.id), root=el('section',null,boxCss+'margin:0;');
    root.id='fhBalanceTrackerPopup';
    dialog.append(root);

    dialog.addEventListener('keydown',event=>{
      if(event.key==='Escape'){
        event.preventDefault();
        event.stopPropagation();
        dialog.close();
      }
    });

    dialog.addEventListener('close',()=>{
      dialog.remove();
      if(launch.isConnected)launch.focus();
    });

    document.body.append(dialog);
    dialog.showModal();
    let busy=false, view=null, rangeFrom='',rangeTo='';
    const showError=(status,error)=>{status.textContent=error.message;status.style.color='#ff9d96';};
    function draw(){
      if(!root.isConnected)return;
      root.replaceChildren();heading(root,'Daily Balance & Recovery');
      const status=el('p',state.error||'Poppo date: '+today()+' · resets 9 PM PKT',subdued);
      root.append(status);
      const refreshBtn=button('Refresh Records',async()=>{if(busy)return;busy=true;status.textContent='Refreshing…';try{await refresh();draw();}catch(e){showError(status,e);}finally{busy=false;}});
      root.append(refreshBtn);
      if(!state.data||state.error)return;
      let e;
      try{e=estimate(state.data,id);}catch(error){showError(status,error);return;}
      view={date:today(),fingerprint:fingerprint(e),estimate:e};
      const header=el('div',null,'background:#101010;border:1px solid #564823;border-radius:9px;padding:12px;margin:10px 0;');
      header.append(el('div',e.confirmed?'Confirmed actual balance':'Today’s estimated balance',subdued),el('strong',e.estimated==null?'Opening balance required':points(e.estimated)+' pts · $'+money(e.estimated/10000),'font-size:22px;color:'+(e.confirmed?'#8edfa9':'#f2cc59')+';display:block;overflow-wrap:anywhere;'));
      if(e.anchor)header.append(el('div','Gross USD value before withdrawal fee.',subdued));
      if(e.anchor){header.append(el('div',(e.confirmed?'✓ Confirmed today':'● Check pending')+' · '+new Date(e.anchor.checked_at).toLocaleString('en-PK',{timeZone:'Asia/Karachi'}),'font-size:11px;margin-top:6px;color:'+(e.confirmed?'#8edfa9':'#e6c16e')+';'));}
      root.append(header);
      if(e.anchor){
        row(root,'Last actual balance',points(e.anchor.actual_points)+' pts · $'+money(n(e.anchor.actual_points)/10000));
        row(root,'Paid receiving since check',points(e.paid));
        row(root,'External gifts since check',points(e.gifts));
        row(root,'Expected additional reward',points(e.reward));
        row(root,'Withdrawn since check',points(e.withdrawn));
        if(e.anchor.difference_points!=null){
          row(root,'Last balance difference',points(e.anchor.difference_points)+' pts',n(e.anchor.difference_points)===0?'#88dfa6':'#f9ac7b');
          if(n(e.anchor.difference_points)!==0){
            const lastTrace=el('div',null,'background:#20201a;border:1px solid #665633;border-radius:8px;padding:9px;margin:8px 0;');
            renderTrace(lastTrace,traceSaved(state.data,id,e.anchor));root.append(lastTrace);
          }
        }
      }
      const daily=el('details');daily.append(el('summary','Today’s receiving & reward calculation','cursor:pointer;color:#ead17d;margin:10px 0;'));
      row(daily,'Paid receiving',points(e.current.paid)+' pts');row(daily,'External gifts',points(e.current.gifts)+' pts');
      row(daily,'Live reward max · '+e.current.level,points(e.current.live)+' pts');row(daily,'Party reward max',points(e.current.party)+' pts');
      row(daily,'Total daily reward max',points(e.current.reward)+' pts');root.append(daily);
      const actual=input(root,e.anchor?'Actual Poppo balance (if different)':'Enter current actual Poppo balance',{placeholder:'e.g. 548,600'});
      const preview=el('div',null,'background:#20201a;border:1px solid #665633;border-radius:8px;padding:9px;margin:8px 0;');
      preview.hidden=true;root.append(preview);
      actual.addEventListener('input',()=>{
        if(!e.anchor||!actual.value.trim()){renderTrace(preview,null);return;}
        try{
          const value=parsePoints(actual.value);
          renderTrace(preview,rewardTrace(state.data,id,e.anchor,view.date,e.current.reward,e.reward,value-e.estimated));
        }catch{renderTrace(preview,null);}
      });
      const remarks=input(root,'Notes (optional)',{mode:'text',placeholder:'Reason for difference'});remarks.maxLength=500;
      const actions=el('div',null,'display:flex;gap:7px;flex-wrap:wrap;margin:9px 0;');root.append(actions);
      async function confirmBalance(useEstimate){
        if(busy)return;
        let value;
        try{value=useEstimate?view.estimate.estimated:parsePoints(actual.value);if(!Number.isSafeInteger(value)||value<0)throw Error('Enter valid actual points.');}
        catch(error){showError(status,error);return;}
        if(useEstimate&&!window.confirm('Have you checked the actual Poppo balance and confirmed it is '+points(value)+' points?'))return;
        busy=true;status.textContent='Checking latest transactions…';
        try{
          const data=await refresh(), fresh=estimate(data,id);
          if(view.date!==today()||fingerprint(fresh)!==view.fingerprint){draw();const msg=root.querySelector('p');showError(msg,Error('Records changed. Review the latest balance before confirming.'));return;}
          const payload=checkPayload(data,id,value,remarks.value.trim(),today(),getUuid());
          const saved=await saveOnce('check:'+id,CHECKS,payload);
          // Refresh verified Cloud rows; do not assume a save based on local UI.
          await refresh();draw();const msg=root.querySelector('p');msg.textContent='✓ Balance recorded. '+(saved.difference_points==null?'Opening baseline established.':'Difference: '+points(saved.difference_points)+' points.');msg.style.color='#88dfa6';
        }catch(error){showError(status,error);}
        finally{busy=false;}
      }
      if(e.anchor&&e.estimated>=0)actions.append(button('Confirm Balance',()=>confirmBalance(true),true));
      actions.append(button(e.anchor?'Update Actual Balance':'Save Opening Balance',()=>confirmBalance(false),!e.anchor));
      root.append(el('p','Confirm only after checking Poppo. Today’s estimate is based on the last actual check, known later changes and daily reward estimates. Rewards claimed after a same-day check may require another update; a difference does not prove a missed reward.',subdued));
      const withdrawal=el('details');withdrawal.append(el('summary','Record Withdrawal / Recovery','cursor:pointer;font-weight:700;color:#f1cf68;margin:12px 0;'));
      const type=el('select',null,'display:block;width:100%;box-sizing:border-box;background:#111;color:white;padding:9px;border:1px solid #665b37;border-radius:7px;');
      [['withdrawal','Withdrawal'],['recovery','Later recovery / coin sale'],['expense','Host payout / other expense']].forEach(([v,l])=>{const op=el('option',l);op.value=v;type.append(op);});withdrawal.append(type);
      const gross=input(withdrawal,'Gross points deducted',{placeholder:'e.g. 500,000'});
      const usd=input(withdrawal,'Actual net withdrawal (USD)',{mode:'decimal',placeholder:'e.g. 49.25'});
      const coin=input(withdrawal,'Recovered coins',{placeholder:'0'});
      const cash=input(withdrawal,'Actual cash recovered (PKR)',{mode:'decimal',placeholder:'0.00'});
      const costs=input(withdrawal,'Actual host payout / other costs (PKR)',{mode:'decimal',placeholder:'0.00'});
      const note=input(withdrawal,'Reference / notes',{mode:'text',placeholder:'Payment or withdrawal reference'});note.maxLength=500;
      const updateFields=()=>{gross.parentElement.style.display=type.value==='withdrawal'?'block':'none';usd.parentElement.style.display=type.value==='withdrawal'?'block':'none';coin.parentElement.style.display=type.value==='expense'?'none':'block';cash.parentElement.style.display=type.value==='expense'?'none':'block';};
      type.value='withdrawal';type.addEventListener('change',updateFields);updateFields();
      const fee=el('p','Record actual receipt after withdrawal fee, not estimated sale revenue. Do not enter the same cash or host payout again.',subdued);withdrawal.append(fee);
      const feePreview=el('p','',subdued);withdrawal.append(feePreview);
      const updateFee=()=>{feePreview.textContent='';
        if(type.value!=='withdrawal'||!gross.value.trim())return;
        try{const total=parsePoints(gross.value)/10000;
          const estimatedFee=total<65?total*.015:1;
          const actualFee=usd.value.trim()?total-parseCash(usd.value):null;
          feePreview.textContent='Gross withdrawal: $'+money(total)+' · '+(actualFee==null?'Estimated fee: $'+money(estimatedFee):'Actual difference / fee: $'+money(actualFee));
        }catch{}
      };
      gross.addEventListener('input',updateFee);usd.addEventListener('input',updateFee);type.addEventListener('change',updateFee);
      withdrawal.append(button('Save Actual Transaction',async()=>{
        if(busy)return;
        let payload;
        try{
          const t=type.value;
          payload={id:getUuid(),host_poppo_id:id,entry_date:today(),entry_type:t,
            gross_points:t==='withdrawal'?parsePoints(gross.value):0,net_usd:t==='withdrawal'?parseCash(usd.value):0,
            recovered_coins:t==='expense'?0:parsePoints(coin.value,true),recovered_pkr:t==='expense'?0:parseCash(cash.value),
            other_cost_pkr:parseCash(costs.value),notes:note.value.trim()};
          if(t==='withdrawal'&&payload.gross_points<=0)throw Error('Enter gross points deducted.');
          if(t==='withdrawal'&&(!usd.value.trim()||payload.net_usd>payload.gross_points/10000+0.005))throw Error('Enter actual net withdrawal USD, not more than gross withdrawal value.');
          if(t==='recovery'&&!payload.recovered_coins&&!payload.recovered_pkr)throw Error('Enter recovered coins or actual PKR.');
          if(t==='expense'&&!payload.other_cost_pkr)throw Error('Enter actual expense.');
          if(t==='withdrawal'&&e.estimated!=null&&payload.gross_points>e.estimated&&!window.confirm('Withdrawn points exceed the estimate. Save the actual withdrawal anyway?'))return;
        }catch(error){showError(status,error);return;}
        if(!window.confirm('Save this actual transaction? It will affect the balance / cash ledger.'))return;
        busy=true;status.textContent='Saving transaction…';
        try{
          await refresh();if(payload.entry_date!==today())throw Error('Poppo day changed. Refresh before saving.');
          await saveOnce('recovery:'+id,RECOVERY,payload);await refresh();draw();
          const msg=root.querySelector('p');msg.textContent='✓ Transaction recorded.';msg.style.color='#88dfa6';
        }catch(error){showError(status,error);}finally{busy=false;}
      },true));
      if(!e.anchor)withdrawal.append(el('p','Set the first actual balance before recording withdrawals. This prevents unknown historical movements from being counted twice.',subdued));
      if(!e.anchor){withdrawal.querySelectorAll('button').forEach(b=>b.disabled=true);}
      root.append(withdrawal);
      const hist=el('details');hist.append(el('summary','Balance check & withdrawal history','cursor:pointer;color:#e7c768;margin:10px 0;'));
      const history=state.data.checks.filter(r=>same(r,id)).sort((a,b)=>String(b.checked_at).localeCompare(String(a.checked_at)));
      history.slice(0,30).forEach(r=>{
        const item=el('div',null,'padding:7px 0;border-bottom:1px solid #403822;');
        item.append(el('strong',r.balance_date+' · '+points(r.actual_points)+' pts · $'+money(n(r.actual_points)/10000)),el('div',r.previous_check_id?'Difference '+points(r.difference_points)+' · inferred net reward/change '+points(r.inferred_reward):'Opening baseline',subdued));
        if(r.previous_check_id&&n(r.difference_points)!==0){
          const trace=el('div',null,'margin-top:5px;');renderTrace(trace,traceSaved(state.data,id,r));item.append(trace);
        }
        hist.append(item);
      });
      const transactions=state.data.recovery.filter(r=>same(r,id)).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
      const reversed=new Set(transactions.filter(t=>t.reverses_id).map(t=>t.reverses_id));
      transactions.slice(0,30).forEach(r=>{
        const item=el('div',null,'padding:7px 0;border-bottom:1px solid #403822;');
        item.append(el('strong',r.entry_date+' · '+r.entry_type+(reversed.has(r.id)?' (reversed)':'')),
          el('div',points(r.gross_points)+' pts · $'+money(r.net_usd)+' · Rs '+money(r.recovered_pkr),subdued));
        if(r.entry_type!=='reversal'&&!reversed.has(r.id)&&r.entry_date===today()){
          item.append(button('Reverse entry',async()=>{
            if(busy||!window.confirm('Reverse this entry? The original remains in history. Recheck the actual balance afterwards.'))return;
            busy=true;try{
              const data=await refresh();if(data.recovery.some(x=>x.reverses_id===r.id))throw Error('Already reversed.');
              const payload={id:getUuid(),host_poppo_id:id,entry_date:today(),entry_type:'reversal',reverses_id:r.id,
                gross_points:-n(r.gross_points),net_usd:-n(r.net_usd),recovered_coins:-n(r.recovered_coins),recovered_pkr:-n(r.recovered_pkr),other_cost_pkr:-n(r.other_cost_pkr),notes:'Correction of '+r.id};
              await saveOnce('reverse:'+r.id,RECOVERY,payload);await refresh();draw();
            }catch(error){showError(status,error);}finally{busy=false;}
          }));
        }
        hist.append(item);
      });
      if(!history.length&&!transactions.length)hist.append(el('p','No records yet.',subdued));
      root.append(hist);
      const report=el('details');report.append(el('summary','Actual recovery & cash result','cursor:pointer;color:#e7c768;margin:10px 0;'));
      const initial=history.find(r=>!r.previous_check_id);
      const from=input(report,'From',{type:'date',value:rangeFrom||initial?.balance_date||today()});
      const to=input(report,'To',{type:'date',value:rangeTo||today()});
      const reportBody=el('div');report.append(reportBody);
      const recalc=()=>{rangeFrom=from.value;rangeTo=to.value;reportBody.replaceChildren();if(!validDate(rangeFrom)||!validDate(rangeTo)||rangeFrom>rangeTo||rangeTo>today()){reportBody.append(el('p','Select a valid period.',subdued));return;}addSummary(reportBody,summary(state.data,[id],rangeFrom,rangeTo));};
      from.addEventListener('change',recalc);to.addEventListener('change',recalc);recalc();root.append(report);
    }
    // Modal is attached immediately after the hook, so draw once connected.
    root.append(el('p','Loading latest balance…',subdued));
    setTimeout(async()=>{if(root.isConnected){try{await refresh();draw();}catch{draw();}}},0);
  }
  function dashboard(){
    const anchor=document.getElementById('hostSettlementSection');if(!anchor)return;
    const section=el('section',null,boxCss+'margin:24px 0;');section.id='fhBalanceTrackerDashboard';anchor.before(section);
    heading(section,'Actual Host Recovery Tracker');
    const status=el('p','Loading tracked host records…',subdued);section.append(status);
    const controls=el('div',null,'display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;');
    const from=input(controls,'From',{type:'date',value:shift(today(),-6)}),to=input(controls,'To',{type:'date',value:today()});
    section.append(controls);
    const output=el('div');section.append(output);
    function draw(){
      output.replaceChildren();
      if(state.error||!state.data){status.textContent=state.error||'Loading…';return;}
      const ids=[...new Set(state.data.checks.map(r=>String(r.host_poppo_id)))];
      status.textContent=ids.length+' tracked host(s). Separate from existing estimated dashboard and settlement totals.';
      if(!validDate(from.value)||!validDate(to.value)||from.value>to.value||to.value>today()){output.append(el('p','Select a valid period.',subdued));return;}
      addSummary(output,summary(state.data,ids,from.value,to.value));
      output.append(el('p','This report uses its own date range. Balance-change inferences are assigned to the day they were checked, including changes spanning several days.',subdued));
    }
    from.addEventListener('change',draw);to.addEventListener('change',draw);
    section.append(button('Refresh Actual Records',async()=>{try{await refresh();}catch{}draw();}));
    refresh().then(draw,draw);
  }
  window.FHBalanceTracker={decorateCard,decoratePopup};
  if(typeof renderHosts==='function'){
    // Initial HTML may already have rendered host cards before this script loaded.
    renderHosts();
    refresh().catch(()=>{});
    let refreshAt=Date.now();
    window.addEventListener('focus',()=>{if(Date.now()-refreshAt>10000){refreshAt=Date.now();refresh().catch(()=>{});}});
    setInterval(()=>{if(document.visibilityState==='visible'&&!document.getElementById('fhBalanceTrackerPopup'))refresh().catch(()=>{});},60000);
  }else dashboard();
})();

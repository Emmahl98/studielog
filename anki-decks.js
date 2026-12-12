const statuses=[
  ['suspended','Uitgesteld','is:suspended'],
  ['buried','Begraven','is:buried'],
  ['new','Nieuw','is:new'],
  ['relearning','Opnieuw leren','is:learn is:review'],
  ['learning','In leerfase','is:learn'],
  ['mature','Volwassen','is:review prop:ivl>=21'],
  ['review','Jong','is:review']
];
const horizons=[[1,'1 maand'],[3,'3 maanden'],[6,'6 maanden'],[12,'1 jaar'],[36,'3 jaar'],[60,'5 jaar']];
const paceDays=30;
const integer=new Intl.NumberFormat('nl-NL');
const decimal=new Intl.NumberFormat('nl-NL',{maximumFractionDigits:2});
const exampleDeck={
  name:'Voorbeelddeck',total:2200,introduced:5*paceDays,
  counts:{new:1862,learning:0,relearning:0,review:263,mature:75,suspended:0,buried:0,other:0}
};

export async function readAnkiDecks(anki){
  const find=async query=>{
    const ids=await anki.call('findCards',{query});
    if(!Array.isArray(ids)||ids.some(id=>!Number.isSafeInteger(id)))throw Error('Ongeldige kaartenlijst van AnkiConnect.');
    return new Set(ids);
  };
  const names=await anki.call('deckNames');
  if(!Array.isArray(names)||names.some(name=>typeof name!=='string'))throw Error('Ongeldige decklijst van AnkiConnect.');
  const cards=[...await find('')];
  const decks=new Map(names.map(name=>[name,{
    name,total:0,introduced:0,counts:Object.fromEntries([...statuses.map(([key])=>[key,0]),['other',0]])
  }]));
  if(!cards.length)return [...decks.values()];

  const matches=await Promise.all(statuses.map(([, ,query])=>find(query)));
  const introduced=await find(`introduced:${paceDays}`);
  for(let i=0;i<cards.length;i+=1000){
    const batch=cards.slice(i,i+1000);
    const groups=await anki.call('getDecks',{cards:batch});
    const assigned=new Set();
    if(!groups||typeof groups!=='object'||Array.isArray(groups))throw Error('Ongeldige deckgegevens van AnkiConnect.');
    for(const [name,ids] of Object.entries(groups)){
      const deck=decks.get(name);
      if(!deck||!Array.isArray(ids))throw Error('De Anki-decks zijn gewijzigd. Haal de gegevens opnieuw op.');
      for(const id of ids){
        if(assigned.has(id))throw Error('AnkiConnect heeft een kaart dubbel toegewezen.');
        assigned.add(id);
        const status=statuses[matches.findIndex(cards=>cards.has(id))]?.[0]??'other';
        deck.total++;
        deck.counts[status]++;
        if(!['suspended','buried','new'].includes(status)&&introduced.has(id))deck.introduced++;
      }
    }
    if(batch.some(id=>!assigned.has(id)))throw Error('De Anki-kaarten zijn gewijzigd. Haal de gegevens opnieuw op.');
  }
  return [...decks.values()];
}

const dayNumber=date=>Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;

export function projectAnkiDeck(deck,now=new Date()){
  const active=deck.total-deck.counts.suspended-deck.counts.buried;
  const started=active-deck.counts.new;
  const perDay=deck.introduced/paceDays;
  const points=horizons.map(([months,label])=>{
    const date=new Date(now.getFullYear(),now.getMonth()+months,1);
    const lastDay=new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
    date.setDate(Math.min(now.getDate(),lastDay));
    const added=Math.min(deck.counts.new,Math.floor(deck.introduced*(dayNumber(date)-dayNumber(now))/paceDays));
    return {label,started:started+added,remaining:deck.counts.new-added};
  });
  return {active,started,perDay,points};
}

function renderOverview(groups,now,example){
  const decks=groups.flat();
  const overview=document.createDocumentFragment();
  const total=document.createElement('h3');
  total.textContent=`${integer.format(decks.reduce((sum,deck)=>sum+deck.total,0))} kaarten in ${groups.length===1?'1 deck':`${integer.format(groups.length)} decks`}`;
  overview.append(total);

  const counts=document.createElement('p');
  counts.textContent=[...statuses,['other','Overig']]
    .map(([key,label])=>[label,decks.reduce((sum,deck)=>sum+deck.counts[key],0)])
    .filter(([label,count])=>label!=='Overig'||count)
    .map(([label,count])=>`${label} ${integer.format(count)}`).join(' · ');
  overview.append(counts);

  if(example){
    const activity=document.createElement('p');
    activity.textContent='Gemiddeld 75 herhalingen per dag over 1 maand.';
    overview.append(activity);
  }

  const forecasts=decks.map(deck=>projectAnkiDeck(deck,now));
  const active=forecasts.reduce((sum,forecast)=>sum+forecast.active,0);
  const started=forecasts.reduce((sum,forecast)=>sum+forecast.started,0);
  const perDay=forecasts.reduce((sum,forecast)=>sum+forecast.perDay,0);
  const pace=document.createElement('p');
  const tempo=example?'Aangenomen voorbeeldtempo':'Tempo';
  pace.textContent=`Nu gestart: ${integer.format(started)} van ${integer.format(active)} actieve kaarten. ${tempo}: ${decimal.format(perDay)} nieuwe kaarten per dag.`;
  overview.append(pace);

  if(active){
    const table=document.createElement('table');
    const header=table.createTHead().insertRow();
    for(const label of ['Over','Gestart','Nog nieuw']){
      const cell=document.createElement('th');
      cell.scope='col';
      cell.textContent=label;
      header.append(cell);
    }
    const body=table.createTBody();
    for(const [index,{label}] of forecasts[0].points.entries()){
      const row=body.insertRow();
      row.insertCell().textContent=label;
      row.insertCell().textContent=integer.format(forecasts.reduce((sum,forecast)=>sum+forecast.points[index].started,0));
      row.insertCell().textContent=integer.format(forecasts.reduce((sum,forecast)=>sum+forecast.points[index].remaining,0));
    }
    overview.append(table);
  }
  return overview;
}

export function bindAnkiDecks(anki,checkProfile){
  const button=document.getElementById('anki-decks-load');
  const status=document.getElementById('anki-decks-status');
  const results=document.getElementById('anki-decks-results');
  const exampleButton=document.getElementById('anki-decks-example');
  const filter=document.getElementById('anki-decks-filter');
  const options=document.getElementById('anki-decks-options');
  let liveChoices=new Map();

  function showDecks(decks,example=false){
    const choices=example?new Map():liveChoices;
    const now=new Date();
    const groups=new Map();
    for(const deck of decks){
      const name=deck.name.split('::',1)[0];
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push(deck);
    }
    const names=[...groups.keys()].sort((a,b)=>a.localeCompare(b,'nl',{numeric:true}));
    const inputs=names.map(name=>{
      const checkbox=document.createElement('input');
      checkbox.type='checkbox';
      checkbox.checked=choices.get(name)??true;
      const label=document.createElement('label');
      label.append(checkbox,document.createTextNode(name));
      return {checkbox,label,name};
    });
    if(!example)liveChoices=new Map(inputs.map(({name,checkbox})=>[name,checkbox.checked]));

    function render(){
      const selected=inputs.filter(({checkbox})=>checkbox.checked).map(({name})=>groups.get(name));
      results.replaceChildren();
      if(selected.length){
        results.append(renderOverview(selected,now,example));
      }else if(decks.length){
        results.textContent='Vink een deck aan om het overzicht te zien.';
      }
    }

    for(const {checkbox,name} of inputs){
      checkbox.addEventListener('change',()=>{
        if(!example)liveChoices.set(name,checkbox.checked);
        render();
      });
    }
    options.replaceChildren(...inputs.map(({label})=>label));
    filter.hidden=!inputs.length;
    render();
    return groups.size;
  }

  exampleButton.addEventListener('click',()=>{
    showDecks([exampleDeck],true);
    status.textContent='Voorbeeldgegevens.';
  });
  button.addEventListener('click',async()=>{
    button.disabled=true;
    exampleButton.disabled=true;
    status.textContent='Anki-decks ophalen…';
    try{
      const profile=await anki.call('getActiveProfile');
      checkProfile(profile);
      const decks=await readAnkiDecks(anki);
      if(await anki.call('getActiveProfile')!==profile)throw Error('Het Anki-profiel is gewijzigd. Haal de decks opnieuw op.');
      const count=showDecks(decks);
      status.textContent=count?`${integer.format(count)} ${count===1?'hoofddeck':'hoofddecks'} opgehaald.`:'Geen Anki-decks gevonden.';
    }catch(error){
      options.replaceChildren();
      filter.hidden=true;
      results.replaceChildren();
      status.textContent=error.message;
    }finally{
      button.disabled=false;
      exampleButton.disabled=false;
    }
  });
}

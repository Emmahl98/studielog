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

function renderDeck(deck,now,example=false){
  const details=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent=`${deck.name} · ${integer.format(deck.total)} kaarten`;
  details.append(summary);

  const counts=document.createElement('p');
  counts.textContent=[...statuses,['other','Overig']]
    .filter(([key])=>key!=='other'||deck.counts.other)
    .map(([key,label])=>`${label} ${integer.format(deck.counts[key])}`).join(' · ');
  details.append(counts);

  if(example){
    const activity=document.createElement('p');
    activity.textContent='Gemiddeld 75 herhalingen per dag over 1 maand.';
    details.append(activity);
  }

  const forecast=projectAnkiDeck(deck,now);
  const pace=document.createElement('p');
  const tempo=example?'Aangenomen voorbeeldtempo':'Tempo';
  pace.textContent=`Nu gestart: ${integer.format(forecast.started)} van ${integer.format(forecast.active)} actieve kaarten. ${tempo}: ${decimal.format(forecast.perDay)} nieuwe kaarten per dag.`;
  details.append(pace);

  if(forecast.active){
    const table=document.createElement('table');
    const header=table.createTHead().insertRow();
    for(const label of ['Over','Gestart','Nog nieuw']){
      const cell=document.createElement('th');
      cell.scope='col';
      cell.textContent=label;
      header.append(cell);
    }
    const body=table.createTBody();
    for(const point of forecast.points){
      const row=body.insertRow();
      row.insertCell().textContent=point.label;
      row.insertCell().textContent=integer.format(point.started);
      row.insertCell().textContent=integer.format(point.remaining);
    }
    details.append(table);
  }
  return details;
}

export function bindAnkiDecks(anki,checkProfile){
  const button=document.getElementById('anki-decks-load');
  const status=document.getElementById('anki-decks-status');
  const results=document.getElementById('anki-decks-results');
  const exampleButton=document.getElementById('anki-decks-example');
  exampleButton.addEventListener('click',()=>{
    const details=renderDeck(exampleDeck,new Date(),true);
    details.open=true;
    results.replaceChildren(details);
    status.textContent='Voorbeeldgegevens. De prognose rekent met 5 nieuwe kaarten per dag.';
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
      const open=new Set([...results.children].filter(item=>item.open).map(item=>item.dataset.deck));
      const now=new Date();
      results.replaceChildren(...decks.sort((a,b)=>a.name.localeCompare(b.name,'nl',{numeric:true})).map(deck=>{
        const details=renderDeck(deck,now);
        details.dataset.deck=deck.name;
        details.open=open.has(deck.name)||decks.length===1;
        return details;
      }));
      status.textContent=decks.length?`${integer.format(decks.length)} decks opgehaald.`:'Geen Anki-decks gevonden.';
    }catch(error){
      results.replaceChildren();
      status.textContent=error.message;
    }finally{
      button.disabled=false;
      exampleButton.disabled=false;
    }
  });
}

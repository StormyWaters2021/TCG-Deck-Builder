import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeRepositoryDeck, expandRepositoryEntries, combineRepositoryEntries, formatRepositoryDeckEdit, parseRepositoryDeckEdit, replaceRepositoryDeck, repositoryCardEditingReady } from './repositoryDeckData.mjs';
const fallback = id => id === 'sensei' ? 'Starting' : 'Life Deck';
const split = { 'Life Deck': 3, 'Sensei Deck': 1 };
const link = { deck: { card: { count: 4, group: split, tags: ['keep'] }, sensei: { count: 1, group: { Starting: 1 } } } };
const octgn = { deck: { card: 4, sensei: 1 }, groups: { 'Life Deck': [{id:'card',qty:2},{id:'card',qty:1}], 'Sensei Deck': [{id:'card',qty:1}], Starting: [{id:'sensei',qty:1}] } };
test('shared deck split and tags preserved', () => { assert.deepEqual(normalizeRepositoryDeck(link, fallback).deck, link.deck); });
test('legacy OCTGN groups preserve both piles and duplicate rows', () => { const {deck,warnings} = normalizeRepositoryDeck(octgn, fallback); assert.deepEqual(deck.card.group,split); assert.equal(deck.sensei.group.Starting,1); assert.deepEqual(warnings,[]); });
test('no saved group uses card-specific fallback; partial allocation keeps total', () => { const {deck} = normalizeRepositoryDeck({deck:{sensei:1,card:{count:4,group:{'Sensei Deck':1}}}},fallback); assert.deepEqual(deck.card.group,{'Sensei Deck':1,'Life Deck':3}); assert.equal(deck.sensei.group.Starting,1); });
test('legacy string group and array payload supported', () => { const {deck} = normalizeRepositoryDeck({cards:[{id:'card',qty:3,group:'Life Deck'},{id:'card',qty:1,group:'Sensei Deck'}]},fallback); assert.deepEqual(deck.card.group,split); });
test('inconsistent totals warn without inflating count', () => { const {deck,warnings} = normalizeRepositoryDeck({deck:{card:{count:4,group:{'Sensei Deck':9}}}},fallback); assert.deepEqual(warnings,['card']); assert.equal(deck.card.count,4); assert.equal(Object.values(deck.card.group).reduce((a,b)=>a+b),4); });
test('display expands per pile and merges only when asked', () => { const entries=expandRepositoryEntries(link.deck,new Map()); assert.equal(entries.length,3); assert.equal(entries.filter(e=>e.octgnSection==='Sensei Deck')[0].qty,1); assert.equal(entries.reduce((n,e)=>n+e.qty,0),5); assert.equal(combineRepositoryEntries(entries.filter(e=>e.id==='card'))[0].qty,4); });
test('editor round trip, quantity changes, tags and legacy groups', () => { const text=formatRepositoryDeckEdit(link.deck); assert.deepEqual(parseRepositoryDeckEdit(text,link.deck,fallback),link.deck); const edited=parseRepositoryDeckEdit(text.replace('card,3,Life Deck','card,2,Life Deck'),link.deck,fallback); assert.deepEqual(edited.card.group,{'Life Deck':2,'Sensei Deck':1}); assert.deepEqual(edited.card.tags,['keep']); assert.equal(edited.card.count,3); const saved=replaceRepositoryDeck(octgn,edited); assert.deepEqual(normalizeRepositoryDeck(saved,fallback).deck,edited); });
test('editor rejects ambiguous split, duplicates, excessive count, invalid pile', () => { assert.throws(()=>parseRepositoryDeckEdit('card,4',link.deck,fallback),/Specify a pile/); assert.throws(()=>parseRepositoryDeckEdit('card,3,Life Deck\ncard,1,Life Deck',link.deck,fallback),/Duplicate/); assert.throws(()=>parseRepositoryDeckEdit('card,99,Life Deck\ncard,1,Sensei Deck',link.deck,fallback),/exceeds/); assert.throws(()=>parseRepositoryDeckEdit('card,1,Unknown',link.deck,fallback,['Life Deck','Sensei Deck']),/Unknown pile/); });
test('complete and conflicting partial sources are flagged', () => {
  const payload = {deck:{card:{count:4,group:split}},groups:{'Sensei Deck':[{id:'card',qty:2}]}};
  const {deck,warnings} = normalizeRepositoryDeck(payload,fallback);
  assert.deepEqual(deck.card.group,split); assert.deepEqual(warnings,['card']);
  assert.deepEqual(normalizeRepositoryDeck({deck:{card:{count:4,group:{'Life Deck':2}}},groups:{'Sensei Deck':[{id:'card',qty:1}]}},fallback).warnings,['card']);
  assert.deepEqual(normalizeRepositoryDeck({deck:{card:{count:4,group:split}},groups:{'Sensei Deck':[{id:'card',qty:1}]}},fallback).warnings,[]);
});
test('invalid and orphaned allocations warn rather than disappear silently', () => {
  const result = normalizeRepositoryDeck({deck:{card:{count:4,group:{'Life Deck':3,'Sensei Deck':-1}}},groups:{Starting:[{id:'orphan',qty:1}]}},fallback);
  assert.deepEqual(new Set(result.warnings),new Set(['card','orphan']));
  assert.equal(result.deck.card.count,4);
});
test('display supports a supplied section resolver without changing stored names', () => {
  const {deck} = normalizeRepositoryDeck({deck:{card:{count:4,group:{'Old Life':3,'Sensei Deck':1}}}},fallback);
  const entries = expandRepositoryEntries(deck,new Map([['card',{Type:'Combat'}]]),(card,pile)=>pile==='Old Life' && card.Type==='Combat'?'Life Deck':pile);
  assert.deepEqual(entries.map(e=>[e.octgnSection,e.qty]),[['Life Deck',3],['Sensei Deck',1]]);
  assert.equal(deck.card.group['Old Life'],3);
});
test('legacy rows and top-level metadata survive edits to other cards', () => {
  const payload={...octgn,source:'keep',groups:{...octgn.groups,Starting:[{id:'sensei',qty:1,note:'keep'}]}};
  const {deck}=normalizeRepositoryDeck(payload,fallback);
  const edited=parseRepositoryDeckEdit(formatRepositoryDeckEdit(deck).replace('card,3,Life Deck','card,2,Life Deck'),deck,fallback);
  const result=replaceRepositoryDeck(payload,edited);
  assert.equal(result.source,'keep'); assert.deepEqual(result.groups.Starting,payload.groups.Starting);
  assert.deepEqual(normalizeRepositoryDeck(result,fallback).deck,edited);
});
test('direct legacy map is not duplicated into top-level metadata', () => {
  const {deck}=normalizeRepositoryDeck({card:4},fallback);
  assert.deepEqual(replaceRepositoryDeck({card:4},deck),{deck});
});

test('card edits wait for the current game config and card catalog', () => {
  const game='dbz-score', ready={game,state:'ready'}, settings={octgnExport:true}, config={sections:[]};
  assert.equal(repositoryCardEditingReady({game,state:'loading'},game,settings,config,[{}]),false);
  assert.equal(repositoryCardEditingReady({game,state:'error'},game,settings,null,[{}]),false);
  assert.equal(repositoryCardEditingReady({game:'old',state:'ready'},game,settings,config,[{}]),false);
  assert.equal(repositoryCardEditingReady(ready,game,settings,null,[{}]),false);
  assert.equal(repositoryCardEditingReady(ready,game,settings,config,[]),false);
  assert.equal(repositoryCardEditingReady(ready,game,settings,config,[{}]),true);
  assert.equal(repositoryCardEditingReady(ready,game,{},null,[]),true);
});

test('integration with existing layout and patched DBZ config', {skip: !process.env.TCG_DECKDB_TEST_LAYOUT || !process.env.TCG_DECKDB_TEST_CONFIG}, async () => {
  const source=readFileSync(process.env.TCG_DECKDB_TEST_LAYOUT,'utf8');
  const {resolveOctgnSection,partitionPinnedDeckEntries,makeDeckDisplayEntries,flowDeckColumnsWithPinned}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const config=JSON.parse(process.env.TCG_DECKDB_TEST_CONFIG);
  const octgnConfig={sections:[{name:'Starting',criteria:{Type:['Sensei','Mastery','Personality - Hero','Personality - Villain','Personality - Rogue']}},{name:'Sensei Deck',criteria:{}},{name:'Life Deck',criteria:{Type:['Combat']}}],defaultSection:'Life Deck'};
  const cards=new Map([['card',{id:'card',Type:'Combat'}],['sensei',{id:'sensei',Type:'Sensei'}]]);
  const {deck}=normalizeRepositoryDeck(octgn,id=>resolveOctgnSection(cards.get(id),null,octgnConfig));
  const entries=expandRepositoryEntries(deck,cards,(card,pile)=>resolveOctgnSection(card,pile,octgnConfig));
  const pinned=partitionPinnedDeckEntries(entries,config.layout.pinnedSections,octgnConfig);
  assert.deepEqual(pinned.header.map(b=>[b.name,b.groups.flatMap(g=>g.items.map(i=>[i.id,i.qty]))]),[['Starting',[['sensei',1]]],['Sensei',[['card',1]]]]);
  assert.deepEqual(pinned.remaining.map(i=>[i.id,i.qty]),[['card',3]]);
  const stream=makeDeckDisplayEntries([{name:'Combat',items:pinned.remaining}],pinned.header,pinned.footer);
  for (const columns of [1,2,3]) {
    const rows=flowDeckColumnsWithPinned(stream,columns).flat();
    assert.equal(rows.reduce((n,e)=>n+e.item.qty,0),5);
    assert.equal(new Set(rows.map(e=>e.entryKey)).size,rows.length);
  }
  const legacy=expandRepositoryEntries({card:{count:1,group:{'Old Life':1}}},cards,(card,pile)=>resolveOctgnSection(card,pile,octgnConfig));
  assert.equal(legacy[0].octgnSection,'Old Life');
});


test('repository pins Score personalities by saved pile only, including Allies and split copies', async () => {
  const source = readFileSync(new URL('./deckDisplayLayout.js', import.meta.url), 'utf8');
  const {resolveOctgnSection, partitionPinnedDeckEntries} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const octgnConfig = {sections:[
    {name:'Starting',criteria:{Type:['Mastery','Personality - Hero','Personality - Villain','Personality - Rogue','Sensei']}},
    {name:'Sensei Deck',criteria:{}},
    {name:'Life Deck',criteria:{Type:['Combat']}},
  ],defaultSection:'Life Deck'};
  const pinnedSections = {header:[
    {name:'Starting',groups:[{name:'Starting',match:{Type:octgnConfig.sections[0].criteria.Type}}]},
    {name:'Sensei',groups:[{name:'Sensei',match:{OCTGN:'Sensei Deck'}}]},
  ]};
  const cards = new Map([
    ['mp',{Type:'Personality - Hero'}],
    ['ally',{Type:'Personality - Hero'}],
    ['split',{Type:'Personality - Villain'}],
    ['sensei',{Type:'Sensei'}],
    ['other',{Type:'Combat'}],
    ['legacy',{Type:'Personality - Rogue'}],
  ]);
  const saved = {deck:{
    mp:{count:1,group:{Starting:1}},
    ally:{count:1,group:{'Life Deck':1}},
    split:{count:3,group:{'Life Deck':2,'Sensei Deck':1}},
    sensei:{count:1,group:{Starting:1}},
    other:{count:1,group:{Starting:1}},
    legacy:{count:1,group:{'Old Life':1}},
  }};
  const {deck} = normalizeRepositoryDeck(saved,id=>resolveOctgnSection(cards.get(id),null,octgnConfig));
  const entries = expandRepositoryEntries(deck,cards,(card,pile)=>resolveOctgnSection(card,pile,octgnConfig));
  const pinned = partitionPinnedDeckEntries(entries,pinnedSections,octgnConfig);
  assert.deepEqual(pinned.header.map(block=>[block.name,block.groups.flatMap(group=>group.items.map(item=>[item.id,item.qty]))]),[
    ['Starting',[['mp',1],['sensei',1],['other',1]]],
    ['Sensei',[['split',1]]],
  ]);
  assert.deepEqual(pinned.remaining.map(item=>[item.id,item.qty,item.octgnSection]),[
    ['ally',1,'Life Deck'],['split',2,'Life Deck'],['legacy',1,'Old Life'],
  ]);
  assert.deepEqual(deck,saved.deck);
  const onlyAlly = entries.filter(item=>item.id==='ally');
  assert.deepEqual(partitionPinnedDeckEntries(onlyAlly,pinnedSections,null,{header:['Starting']}).header,[]);
  assert.equal(resolveOctgnSection(cards.get('ally'),null,octgnConfig),'Starting');
  assert.equal(resolveOctgnSection(cards.get('other'),null,octgnConfig),'Life Deck');
  assert.equal(resolveOctgnSection(cards.get('ally'),'Old Life',octgnConfig),'Old Life');
  assert.equal(resolveOctgnSection(cards.get('ally'),'Life Deck',null),'Life Deck');
  const subgroupLayout={header:[{name:'Starting',groups:[
    {name:'MPs',match:{Type:['Personality - Hero','Personality - Villain']}},
    {name:'Sensei',match:{Type:'Sensei'}},
  ]}]};
  const grouped=partitionPinnedDeckEntries(entries,subgroupLayout,octgnConfig);
  assert.deepEqual(grouped.header[0].groups.map(group=>[group.name,group.items.map(item=>item.id)]),[['MPs',['mp']],['Sensei',['sensei']]]);
});

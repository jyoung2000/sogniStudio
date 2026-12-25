// A deliberate preference is separate from a render rating. Only show the
// actual examples selected by the same consent and ranking path as writing.
export function setupTeaching({learning,read}){
 const el=id=>document.getElementById('teach'+id)
 const panel=el('Panel'),before=el('Before'),after=el('After'),why=el('Why'),status=el('Status'),examples=el('Examples')
 let suggestion,owner,revision=0
 function empty(){
  revision++
  examples.hidden=true
  examples.replaceChildren()
  before.value=after.value=why.value=status.textContent=''
 }
 function load(){
  empty()
  const {model,media,text,index,name}=read()
  owner=model
  const original=suggestion?.model===model&&suggestion.shots[index]
  before.value=original&&original!==text?original.slice(0,8192):''
  after.value=text.slice(0,8192)
  el('Target').textContent=(name||model||'Select a model')+' · '+media
  if(before.value)status.textContent='Review the change from your last Screenwriter draft.'
 }
 panel.ontoggle=()=>{
  if(panel.open)load()
  else{revision++;examples.hidden=true}
 }
 el('Load').onclick=load
 el('Save').onclick=async()=>{
  const {model,media}=read()
  if(!owner||owner!==model){load();status.textContent='The model changed. Review the lesson before saving.';return}
  const token=++revision
  el('Save').disabled=true
  try{
   const message=await learning.teach({model,media,before:before.value,text:after.value,feedback:why.value})
   if(revision===token){status.textContent=message;examples.hidden=true}
  }catch(e){if(revision===token)status.textContent=e.message}
  finally{el('Save').disabled=false}
 }
 el('Check').onclick=async()=>{
  const {model,media,query}=read()
  if(model!==owner)load()
  const token=++revision
  const memory=await learning.context({model,media,text:query})
  if(token!==revision||model!==read().model)return
  examples.replaceChildren()
  examples.hidden=false
  const names={corrections:'Learned edit',prefer:'Liked',avoid:'Avoid',unrated:'Example'}
  for(const [group,items] of Object.entries(memory||{})){
   for(const item of items){
    const header=document.createElement('strong'),body=document.createElement('p')
    header.textContent=names[group]
    body.textContent=[item.before&&'Before · '+item.before,item.preferred&&'Preferred · '+item.preferred,
     item.why,item.text,item.notes,item.feedback].filter(Boolean).join('\n')
    examples.append(header,body)
   }
  }
  if(!memory)examples.textContent='No examples available. Check this model’s lessons and sharing settings.'
 }
 function clear(){
  suggestion=owner=undefined;panel.open=false;el('Target').textContent='';empty()
 }
 function suggest(model,shots){
  suggestion={model,shots:[...shots]}
  if(panel.open)panel.open=false
 }
 return {clear,suggest}
}

const actions=[
 'holds a red envelope in the left hand', 'turns right at the gate',
 'hands a brass key to @image2', 'steps into the pool of light',
 'sets the glass down without spilling', 'pauses before entering the train',
 'points at the clock', 'picks up the blue notebook', 'looks toward the camera',
 'slides a white cup across the table'
]
const cases=[]
for(const [i,action] of actions.entries()){
 for(const [j,seconds] of [5,6,7,8,9,10,11,12,14,15].entries()){
  const line='Take '+(i+1)+'-'+(j+1)+'.'
  const scene='@image1 '+action+' and (S1) says [English] "'+line+'"'
  cases.push({vars:{scene,line,action,seconds,frame:Math.round(seconds*24*(i+1)/12),pin:j%2===0}})
 }
}
module.exports=cases

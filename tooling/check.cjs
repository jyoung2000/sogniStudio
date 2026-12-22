module.exports=(output,{vars})=>{
 const {prompt,frame,frames}=JSON.parse(output)
 return frame===vars.frame&&frames>=24*vars.seconds&&prompt.includes('<Picture 3> is the keyframe')&&
  prompt.includes('<Subject 1> '+vars.action.replace('@image2','<Subject 2>'))&&
  prompt.includes('<d>[English] '+vars.line+'</d>')&&!prompt.includes('@image')&&
  prompt.includes('camera cuts to')===vars.pin
}

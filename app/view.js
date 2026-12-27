import {places} from './places.js'
export const clamp=(x,l,h)=>Math.max(l,Math.min(h,x))
export function preset(id,aspect=1) {
 const [[x,y,z], at,level,ev]=places[id]||places.living;
 const u=at[0]-x,v=at[1]-y;
 // Keep the street vanishing point above the controls on wide screens.
 // Preserve the photographer's original upward view on square screens.
 const rise=id==='avenue'?clamp(Math.pow(1.13/Math.max(.1,aspect),1.23),.61,1):1
 return {x,y,z,level,yaw:Math.atan2(u,v),pitch:id==='living'?.008:Math.atan2((at[2]-z)*rise,Math.hypot(u,v)),ev}
}
const smooth=(a,b,x)=>{let t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)}
export function eyeEV(p){
 const {x,y,z}=p
 // Ease exposure across thresholds. The pergola and north terrace sit in the shade.
 const house=smooth(-1.1,.74,Math.min(x+6.62,7.37-x,y+(x< -1.7?.94:.02),8.45-y))*smooth(9.45,6.84,z)
 const gardenShade=smooth(-1.88,3.44,y)*smooth(19.2,11.3,y)*smooth(16.3,9.1,Math.abs(x))
 const porch=1-smooth(.4,3.05,Math.hypot(x+.31,y+.26))
 // The noon sun reaches both lanes. Meter for sunlit masonry and keep
 // some fill on the recessed terrace and at the threshold.
 const street=smooth(-9.35,-13.8,y)
 const outside=.24+.072*street+(.76*gardenShade+.54*porch)*smooth(9,2.75,z)
 return outside+(1.78-outside)*house
}
export function view(p,aspect,zoom=1){
 const sy=Math.sin(p.yaw),cy=Math.cos(p.yaw),sp=Math.sin(p.pitch),cp=Math.cos(p.pitch)
 const dy=clamp(.83/Math.max(.01,aspect),.504,.82)/zoom,dx=aspect*dy
 return {eye:[p.x,p.y,p.z],forward:[sy*cp,cy*cp,sp],right:[cy*dx,-sy*dx,0],up:[-sy*sp*dy,-cy*sp*dy,cp*dy],bias:0}
}
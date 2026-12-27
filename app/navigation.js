/* Metric navigation built from the evaluated Blender mesh. Camera sampling density
   never constrains motion. Ground/terrace, upper storey and stairs have separate
   walk surfaces. The only connections are at the two actual stair landings. */
(() => {
'use strict';
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const hypot=Math.hypot;
const segment=(p,q)=>hypot(p.x-q.x,p.y-q.y,p.z-q.z);
class Walkways {
  static async open(){
    const [cfg,b64]=window.casaWalk;
    const zip=Uint8Array.fromBase64?Uint8Array.fromBase64(b64):Uint8Array.from(atob(b64),s=>s.charCodeAt(0));
    const bytes=new Uint8Array(await new Response(new Blob([zip]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    if(bytes.length!==cfg.w*cfg.h*4)throw Error('平面数据不完整');
    return new Walkways(cfg,bytes);
  }
  constructor({x,y,w,h,d},bytes){
    Object.assign(this,{x0:x,y0:y,w,h,d,bytes,n:w*h});
  }
  index(x,y){return Math.round((x-this.x0)/this.d)+this.w*Math.round((y-this.y0)/this.d);}
  clearance(x,y,level=0){
    if(x<this.x0||y<this.y0||x>this.x0+(this.w-1)*this.d||y>this.y0+(this.h-1)*this.d)return 0;
    return this.bytes[this.index(x,y)+this.n*level] || 0;
  }
  tier(x,y,level){
    if(y>3.89 && y<4.02 && ((level===0 && x>1.055 && x<1.802)||(level===1 && x>-.12 && x<.61)))return 2;
    if(level===2&&y<=3.89)return x>.83?0:1;
    return level;
  }
  eye(x,y,level){
    if(level===1)return 5.125;
    if(level===2){
      const t=clamp((y-3.873)/2.95,0,1);
      return 1.775+1.675*(x>.84?t:2-t);
    }
    const tx=(x-this.x0)/this.d,ty=(y-this.y0)/this.d;
    const a=Math.floor(tx),b=Math.floor(ty),fx=tx-a,fy=ty-b;
    const pos=a+this.w*b+3*this.n;
    const field=this.bytes,w=this.w;
    const lo=field[pos]*(1-fx)+field[pos+1]*fx;
    const hi=field[pos+w]*(1-fx)+field[pos+w+1]*fx;
    const h=(lo*(1-fy)+hi*fy)/400-.15;
    return h+1.295+.187*clamp((.465-h)/.397,0,1);
  }
  ground(x,y,l){
    if(l===1)return 3.83;
    if(l===2)return this.eye(x,y,2)-1.295;
    const z=this.eye(x,y,0)-1.295;
    if(z>=.465)return z;
    if(z<=.255)return z-.187;
    return (z-.187*.465/.397)/(1-.187/.397);
  }
  location(x,y,l){
    if(l===2)return 'stair';
    if(l===1){
      if(x< -1.855)return y<4.21?'twins':x> -2.727&&y>5.955?'laundry':'bath';
      if(x<1.494)return 'gallery';
      if(y<4.881)return 'suite';
      return x<4.742?'closet':'ensuite';
    }
    if((y<-.009&&(x> -1.94||y<-.94))||x< -6.595||x>7.34||y>8.50){
      if(y< -9.646)return 'street';
      if(y<=-.008)return Math.abs(x+.31)<1.1&&y> -1.808?'porch':'garden';
      if(x>7.30 && y>2.2 && y<8.60)return 'pergola';
      if(y>8.42)return y<11.13?'terrace':'orchard';
      return 'side';
    }
    if(x< -1.846)return y<3.489?'study':'guest';
    if(x>1.48)return y<3.945?'salon':y>5.645&&x>4.437?'kitchen':'dining';
    return y>4.014&&x>-.301?'powder':'hall';
  }
  steer(x,y,level,ux,uy){
    // Probe a short arc in front of the feet. The camera never changes yaw,
    // and every substep still goes through the level and clearance tests.
    if(level===2||this.clearance(x,y,level)>16)return [ux,uy];
    if(y>3.43&&y<4.14&&x>-.39&&x<2.05)return [ux,uy];
    const ray=(a,b)=>{
      let sum=0,reach=0;
      for(let i=1;i<=16;i++){
        const t=i*.022;
        const gap=this.clearance(x+t*a,y+t*b,level);
        if(!gap)break;
        reach=t;sum+=Math.min(5,gap);
      }
      return {reach,sum};
    };
    // Table chairs form a concave notch on each side of the breakfast seat.
    // When approaching straight on, leave clearance to slide along the
    // outer arc of the chair nearest the camera, with no forced yaw change.
    if(level===0 && uy>.76 && Math.abs(x-3.96)>.26 && x>2.58 && x<5.48 && y>4.29 && y<5.37){
      const side=x>=3.96?1:-1;
      const angle=Math.min(1,Math.max(0,(Math.abs(x-3.96)-.78)/.58));
      const line=4.58+.43*angle;
      if(y>line-.204 && y<line+.185){
        const t=clamp((line-y)*2.72+.52*angle,.035,.95);
        const a=side*Math.sqrt(1-t*t);
        if(angle>.97 && this.clearance(x,y+.18,level))return [0,1];
        if(this.clearance(x+a*.09,y+t*.09,level))return [a,t];
        if(this.clearance(x+side*.09,y,level))return [side,0];
      }
    }
    const straight=ray(ux,uy);
    if(straight.reach>=.33)return [ux,uy];
    let score=-1,heading=[ux,uy],winner=0;
    const previous=this.lastSteer;
    const same=previous && Math.hypot(previous.x-x,previous.y-y)<.13 && ux*previous.ux+uy*previous.uy>.92;
    for(let j=0;j<=9;j++){
      for(const sign of [1,-1]){
        const turn=sign*j*Math.PI/18;
        const cs=Math.cos(turn),sn=Math.sin(turn);
        const a=cs*ux-sn*uy,b=cs*uy+sn*ux;
        const {reach,sum}=j?ray(a,b):straight;
        if(reach<.044)continue;
        if(j>=8 && (!same || !previous.winner) && reach<.19)continue;
        const side=same && previous.winner*sign>0?.035:0;
        const rank=reach*(.37+.63*cs)+.00069*sum+side-.0065*j;
        if(rank>score){score=rank;heading=[a,b];winner=sign*j;}
        if(!j)break;
      }
    }
    this.lastSteer={x,y,ux,uy,winner};
    if(Math.abs(winner)>=7){
      // Do not drift sideways along an unbroken wall when walking into it.
      const [a,b]=heading;
      const free=level===0&&x>3.29&&x<6.23&&y>1.31&&y<4.29;
      if(!free&&!this.clearance(x+a*.36+ux*.155,y+b*.36+uy*.155,level))return [ux,uy];
    }
    return heading;
  }
  move(p,dx,dy){
    let {x,y,level}=p;
    const chunks=Math.max(1,Math.ceil(hypot(dx,dy)/.018));
    const length=hypot(dx,dy);if(length<1e-8)return {...p};
    const ux=dx/length,uy=dy/length,d=length/chunks;
    const allow=(tx,ty)=>{
      const nl=this.tier(tx,ty,level);
      if(!this.clearance(tx,ty,nl))return false;
      const next=this.eye(tx,ty,nl);
      if(Math.abs(next-this.eye(x,y,level))>.125)return false;
      x=tx;y=ty;level=nl;return true;
    };
    for(let i=0;i<chunks;i++){
      const [sx,sy]=this.steer(x,y,level,ux,uy);dx=d*sx;dy=d*sy;
      if(allow(x+dx,y+dy))continue;
      if(Math.abs(dx)>.17*Math.abs(dy)&&allow(x+dx,y))continue;
      if(Math.abs(dy)>.17*Math.abs(dx)&&allow(x,y+dy))continue;
      for(const a of [.52,-.52,.91,-.91]){
        const tx=x+(dx*Math.cos(a)-dy*Math.sin(a))*.85;
        const ty=y+(dy*Math.cos(a)+dx*Math.sin(a))*.85;
        if(allow(tx,ty))break;
      }
    }
    return {x,y,z:this.eye(x,y,level),level};
  }
  visible(a,b){
    if(a.level!==b.level)return false;
    // A full grid traversal catches clipped corners of chair legs, landings
    // and the edge of an open door even between very close waypoints.
    const x=(a.x-this.x0)/this.d+.5, y=(a.y-this.y0)/this.d+.5;
    const ex=(b.x-this.x0)/this.d+.5, ey=(b.y-this.y0)/this.d+.5;
    let c=Math.floor(x),r=Math.floor(y);
    const u=Math.floor(ex),v=Math.floor(ey);
    const sx=Math.sign(u-c),sy=Math.sign(v-r);
    const stepX=sx?1/Math.abs(ex-x):Infinity,stepY=sy?1/Math.abs(ey-y):Infinity;
    let tx=sx?Math.abs(c+(sx>0?1:0)-x)*stepX:Infinity;
    let ty=sy?Math.abs(r+(sy>0?1:0)-y)*stepY:Infinity;
    const offset=this.n*a.level;
    const cell=(i,j)=>this.bytes[offset+j*this.w+i];
    if(!cell(c,r))return false;
    while(c!==u||r!==v){
      if(r===v||(c!==u&&tx<ty-1e-9)){c+=sx;tx+=stepX;}
      else if(c===u||ty<tx-1e-9){r+=sy;ty+=stepY;}
      else {
        if(!cell(c+sx,r)||!cell(c,r+sy))return false;
        c+=sx;r+=sy;tx+=stepX;ty+=stepY;
      }
      if(!cell(c,r))return false;
    }
    return true;
  }
  nearest(p){
    if(this.clearance(p.x,p.y,p.level))return {...p,z:this.eye(p.x,p.y,p.level)};
    for(let r=.025;r<=.45;r+=.025){
      for(let u=0;u<32;u++){
        const x=p.x+r*Math.cos(u*.19634954),y=p.y+r*Math.sin(u*.19634954);
        if(this.clearance(x,y,p.level)>1)return {x,y,z:this.eye(x,y,p.level),level:p.level};
      }
    }
    return null;
  }
  route(source,target,stride=3){
    const start=this.nearest(source),end=this.nearest(target);
    if(!start || !end)return null;
    if(this.visible(start,end))return [start,end];
    const w=Math.ceil(this.w/stride),h=Math.ceil(this.h/stride),n=w*h;
    const cell=stride*this.d,half=cell/2;
    const id=(x,y,l)=>x+w*y+n*l;
    const xy=(j)=>{
      const level=Math.floor(j/n);
      const i=j-level*n;
      const x=this.x0+(i%w)*cell,y=this.y0+Math.floor(i/w)*cell;
      return {x,y,level,z:this.eye(x,y,level)};
    };
    const find=(p)=>{
      const x=Math.round((p.x-this.x0)/cell),y=Math.round((p.y-this.y0)/cell);
      for(let r=0;r<4;r++){
        for(let dx=-r;dx<=r;dx++)for(let dy=-r;dy<=r;dy++){
          const i=id(x+dx,y+dy,p.level),s=xy(i);
          if(this.clearance(s.x,s.y,s.level)&&this.visible(p,s))return i;
        }
      }
      return -1;
    };
    const first=find(start),last=find(end);
    if(first<0||last<0)return stride>1?this.route(source,target,stride-1):null;
    const prev=new Int32Array(3*n).fill(-1),distance=new Float32Array(3*n).fill(Infinity);
    const seen=new Uint8Array(3*n);
    const queue=[];
    function push(index,rank){
      let k=queue.length;
      while(k!==0){
        const p=(k-1)>>1;
        if(queue[p][1]<=rank)break;
        queue[k]=queue[p];k=p;
      }
      queue[k]=[index,rank];
    }
    function pop(){
      const t=queue[0][0],back=queue.pop();
      if(!queue.length)return t;
      let i=0;
      for(;;){
        let k=2*i+1;if(k>=queue.length)break;
        if(k+1<queue.length && queue[k+1][1]<queue[k][1])k++;
        if(back[1]<=queue[k][1])break;
        queue[i]=queue[k];i=k;
      }
      queue[i]=back;return t;
    }
    const nb=[-1,1,-w,w,1+w,-1-w,w-1,1-w];
    distance[first]=0;push(first,0);
    while(queue.length){
      const node=pop();
      if(node===last)break;
      if(seen[node])continue;
      seen[node]=1;
      const a=xy(node);
      let link=-1;
      if(a.y>3.835&&a.y<3.992){
        if(a.x>1.06&&a.x<1.795&&(a.level===2||a.level===0))link=node+(a.level===2?-2:2)*n;
        if(a.x>-.115&&a.x<.604&&(a.level===2||a.level===1))link=node+(a.level===2?-1:1)*n;
      }
      for(let j=0;j<(link<0?8:9);j++){
        const k=j===8?link:node+nb[j];
        if(seen[k])continue;
        const b=xy(k);
        const free=this.clearance(b.x,b.y,b.level);
        if(!free)continue;
        if(j>=4 && j!==8 && (!this.clearance(b.x,a.y,b.level)||!this.clearance(a.x,b.y,b.level)))continue;
        const dz=Math.abs(b.z-a.z);
        if(dz>.152)continue;
        const step=j===8?.04:cell*(j>=4?1.414214:1)+.11*dz;
        const alt=distance[node]+step*(1+.55*Math.max(0,1-free/10));
        if(alt>=distance[k])continue;
        if(j!==8&&stride>1&&!this.visible(a,b))continue;
        prev[k]=node;distance[k]=alt;
        push(k,alt+Math.hypot(b.x-end.x,b.y-end.y));
      }
    }
    if(prev[last]<0 && first!==last)return stride>1?this.route(source,target,stride-1):null;
    const raw=[end];
    for(let j=last;j!==first;j=prev[j])raw.push(xy(j));
    raw.push(xy(first),start);raw.reverse();
    const path=[start];
    let j=0;
    while(j<raw.length-1){
      let k=j+1;
      if(raw[j].level===raw[k].level){
        while(k+1<raw.length && raw[k+1].level===raw[j].level && this.visible(raw[j],raw[k+1])){
          // A thin corner is easier to round with an intermediate waypoint.
          if(k>j+2 && this.clearance(raw[k].x,raw[k].y,raw[k].level)<2)break;
          k++;
        }
      }
      if(segment(path.at(-1),raw[k])>.002 || path.at(-1).level!==raw[k].level)path.push(raw[k]);
      j=k;
    }
    return path;
  }
}
window.CasaNavigation=Walkways;
})();

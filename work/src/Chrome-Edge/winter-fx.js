function winterFx(mode,x,y,rays,life,fleck){
  "use strict";
  if(!["flakes","fairy","tinsel","firework","blizzard","confetti"].includes(mode))return false;
  const colors=["#ff4566","#ffcf5a","#55efce","#93cdff","#ff8be3","#fff4d2"];
  const random=Math.random;
  const frame=(dx,dy,rotate,scale,opacity)=>({
    transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) rotate(${rotate}deg) scale(${scale})`,opacity
  });
  const snow="background:#efffff;clip-path:polygon(45% 0,55% 0,55% 19%,66% 9%,72% 15%,55% 32%,55% 41%,64% 36%,70% 14%,78% 16%,75% 30%,92% 20%,98% 30%,79% 40%,94% 44%,92% 52%,70% 46%,61% 50%,70% 55%,92% 49%,94% 57%,79% 61%,98% 71%,92% 81%,75% 71%,78% 85%,70% 87%,64% 65%,55% 60%,55% 69%,72% 86%,66% 92%,55% 82%,55% 100%,45% 100%,45% 82%,34% 92%,28% 86%,45% 69%,45% 60%,36% 65%,30% 87%,22% 85%,25% 71%,8% 81%,2% 71%,21% 61%,6% 57%,8% 49%,30% 55%,39% 50%,30% 46%,8% 52%,6% 44%,21% 40%,2% 30%,8% 20%,25% 30%,22% 16%,30% 14%,36% 36%,45% 41%,45% 32%,28% 15%,34% 9%,45% 19%)";
  const emit=(size,style,frames,duration)=>fleck(mode,x,y,0,0,size,0,duration,{style,frames});
  const pick=()=>colors[Math.floor(random()*colors.length)];
  if(mode==="flakes"){
    const drift=random()*32-16,angle=random()*90;
    emit(14+random()*9,snow,[frame(0,0,angle,.7,1),frame(drift,13,angle+42,1,.96),frame(drift-5,52,angle+115,.35,0)],life*1.55);
  }else if(mode==="fairy"){
    const tint=pick();
    emit(7+random()*4,`border-radius:50%;background:white;box-shadow:0 0 3px 2px ${tint},0 0 11px 4px ${tint}`,
      [frame(0,0,0,.4,1),frame(0,0,0,1,.95),frame(0,-9,0,.12,0)],life);
  }else if(mode==="tinsel"){
    const tilt=random()*180;
    emit(15,`border-radius:2px;height:4px;background:linear-gradient(90deg,${pick()},white 45%,${pick()})`,
      [frame(0,0,tilt,.75,1),frame(5,9,tilt+90,1,1),frame(-4,34,tilt+240,.3,0)],life*1.2);
  }else{
    const phase=random()*Math.PI*2;
    const count=Math.floor(rays*1.65);
    for(let i=0;i<count;i++){
      const angle=phase+i*2*Math.PI/count;
      const tint=colors[i%colors.length],distance=40+random()*43;
      const dx=Math.cos(angle)*distance,dy=Math.sin(angle)*distance;
      const deg=angle*180/Math.PI;
      if(mode==="firework"){
        emit(18,`height:3px;border-radius:4px;background:linear-gradient(90deg,transparent,${tint} 68%,white);box-shadow:2px 0 6px ${tint}`,
          [frame(0,0,deg,.25,1),frame(dx*.8,dy*.8,deg,1,1),frame(dx,dy+13,deg,.12,0)],life*(.83+random()*.4));
      }else if(mode==="blizzard"){
        emit(12+random()*10,snow,[frame(0,0,deg,.25,1),frame(dx*.6-dy*.28,dy*.6+dx*.28,deg+90,1,1),frame(dx,dy+24,deg+190,.35,0)],life*1.5);
      }else{
        const lift=32+random()*47;
        emit(5+random()*4,`height:12px;border-radius:1px;background:${tint}`,
          [frame(0,0,deg,.45,1),frame(dx*.65,-lift,deg+138,1,1),frame(dx,-lift+22,deg+254,.85,.98),frame(dx*1.2,50+random()*35,deg+420,.5,0)],life*(1.55+random()*.4));
      }
    }
  }
  return true;
}

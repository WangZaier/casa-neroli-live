// Opacity charts are individual compound leaves. Decimating them across
// texture seams breaks the silhouette and creates flashes whenever LOD changes.
// Preserve their index triplets and simplify only the woody part of the tree.
export function preserveSprays(complete,lod,positions){
 if(complete===lod)return lod
 const leaf=id=>{const mat=positions[id*4+3];return mat===234||mat===266}
 const result=new Uint32Array(complete.length)
 let n=0
 for(const [list,keepLeaf] of [[lod,false],[complete,true]]){
    for(let i=0;i<list.length;i+=3){
       if(leaf(list[i])!==keepLeaf)continue
       if(n+3>=complete.length)return complete
       result[n++]=list[i];result[n++]=list[i+1];result[n++]=list[i+2]
    }
 }
 return result.subarray(0,n)
}
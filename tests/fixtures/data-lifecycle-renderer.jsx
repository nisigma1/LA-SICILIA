import React from 'react';import {createRoot} from 'react-dom/client';import {useData} from '../../src/app/useData';
const pending=[];const root=createRoot(document.getElementById('root'));
function Screen({label}){const load=React.useCallback(()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),[label]);const state=useData(load);return <div data-screen={label} data-error={state.error?'yes':'no'}><span data-value>{state.data??''}</span></div>;}
window.lifecycle={mount(label){root.render(<Screen key={label} label={label}/>);},unmount(){root.render(<p data-unmounted>Closed</p>);},count(){return pending.length;},resolve(index,value){pending[index].resolve(value);},reject(index,message){pending[index].reject(Error(message));}};

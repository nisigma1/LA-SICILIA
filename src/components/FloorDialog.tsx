import {useEffect,useId,useRef,type ReactNode} from 'react';
import {Button} from './ui';
/** Dynamic-floor dialogs only; the pilot's existing dialogs are unchanged. */
export function FloorDialog({title,children,onCancel}:{title:string;children:ReactNode;onCancel():void}){
 const ref=useRef<HTMLDialogElement>(null),id=useId();
 useEffect(()=>{const opener=document.activeElement as HTMLElement|null;ref.current?.showModal();ref.current?.querySelector<HTMLElement>('[data-floor-cancel]')?.focus();return()=>{ref.current?.close();if(opener?.isConnected)opener.focus();};},[]);
 return <dialog ref={ref} className="checkout-dialog floor-dialog" aria-labelledby={id} onCancel={e=>{e.preventDefault();e.stopPropagation();onCancel();}}><h2 id={id}>{title}</h2>{children}<footer><Button data-floor-cancel onClick={onCancel}>Anulo</Button></footer></dialog>;
}

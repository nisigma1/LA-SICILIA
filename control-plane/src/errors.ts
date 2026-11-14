export class ControlError extends Error { constructor(readonly status:number,readonly code:string){super(code);} }
export function requireControl(condition:unknown,status=403,code='FOX_CP_DENIED'):asserts condition {if(!condition)throw new ControlError(status,code);}

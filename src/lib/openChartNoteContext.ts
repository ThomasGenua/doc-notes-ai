import {createContext} from 'react';
/** Routes through the app's ordinary chart authorization and unsaved-work guard. */
export const OpenChartNoteContext=createContext<((id:string,forceFresh?:boolean)=>Promise<void>)|null>(null);

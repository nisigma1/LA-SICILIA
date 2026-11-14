import type {CafeTable,SalesReport} from '../domain/types';
import {tableDisplayCode,tableDisplayArea} from './tableIdentity';
import type {Area} from '../domain/types';
export const positionLabel=(table:CafeTable)=>table.profile?table.displayLabel!:tableDisplayCode(table.code);
export const positionArea=(table:CafeTable)=>table.profile?table.areaName!:tableDisplayArea(table.code,table.area as Area);
export const historicalPositionLabel=(sale:SalesReport['recentSales'][number])=>sale.tableLabelSnapshot??tableDisplayCode(sale.tableCode);

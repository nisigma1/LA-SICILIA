import {useData} from './useData';
import {CATEGORIES} from '../domain/definitions';
import type {Category} from '../domain/types';
const load=():Promise<readonly Category[]>=>window.fox.categories?window.fox.categories.list():Promise.resolve(CATEGORIES);
export function useCategories(){const state=useData(load);return {...state,data:window.fox.categories?state.data:CATEGORIES};}

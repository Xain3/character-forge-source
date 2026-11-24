import i18next from 'i18next';
import {initReactI18next} from 'react-i18next';
import en from './locales/en.json';

const i18n=i18next.createInstance();
export const frontendLanguageKey='character-forge:frontend-language';
export const frontendLanguages=['en'] as const;
export type FrontendLanguage=typeof frontendLanguages[number];

export function isFrontendLanguage(value:string|null):value is FrontendLanguage{
 return frontendLanguages.some(language=>language===value);
}

export async function applyFrontendDefault(value:unknown){
 if(typeof value!=='string'||!isFrontendLanguage(value))throw new Error(`Unsupported configured interface language: ${String(value)}`);
 if(!isFrontendLanguage(window.localStorage.getItem(frontendLanguageKey)))await i18n.changeLanguage(value);
}

const storedLanguage=typeof window==='undefined'?null:window.localStorage.getItem(frontendLanguageKey);

void i18n.use(initReactI18next).init({
 resources:{en:{translation:en}},
 lng:isFrontendLanguage(storedLanguage)?storedLanguage:'en',
 fallbackLng:'en',
 initAsync:false,
 interpolation:{escapeValue:false},
});

if(typeof document!=='undefined'){
 document.documentElement.lang=i18n.resolvedLanguage||'en';
 i18n.on('languageChanged',language=>{document.documentElement.lang=language;});
}

export default i18n;

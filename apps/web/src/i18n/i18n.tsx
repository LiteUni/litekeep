import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createSignal, useContext } from 'solid-js'
import enCatalog from './en.json'

type TranslationNode = string | { [key: string]: TranslationNode }
type TranslationVars = Record<string, string | number | boolean | undefined>

export interface I18nContextValue {
  locale: Accessor<string>
  setLocale: (next: string) => void
  t: (key: string, vars?: TranslationVars) => string
}

const catalogs: Record<string, TranslationNode> = {
  en: enCatalog,
}

const pluralRulesCache = new Map<string, Intl.PluralRules>()

function getPluralRules(locale: string): Intl.PluralRules {
  let rules = pluralRulesCache.get(locale)
  if (!rules) {
    rules = new Intl.PluralRules(locale)
    pluralRulesCache.set(locale, rules)
  }
  return rules
}

function lookupPath(root: TranslationNode | undefined, path: string): string | undefined {
  let current: TranslationNode | undefined = root
  for (const segment of path.split('.')) {
    if (current === undefined || typeof current === 'string') {
      return undefined
    }
    current = current[segment]
  }
  return typeof current === 'string' ? current : undefined
}

function interpolate(template: string, vars?: TranslationVars): string {
  if (!vars) {
    return template
  }
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name: string) => {
    const value = vars[name]
    return value === undefined ? match : String(value)
  })
}

function translate(locale: string, key: string, vars?: TranslationVars): string {
  const catalog = catalogs[locale] ?? catalogs.en
  const count = typeof vars?.count === 'number' ? vars.count : undefined

  let template: string | undefined
  if (count !== undefined) {
    const pluralKey = `${key}_${getPluralRules(locale).select(count)}`
    template =
      lookupPath(catalog, pluralKey) ??
      lookupPath(catalog, `${key}_other`) ??
      lookupPath(catalogs.en, pluralKey) ??
      lookupPath(catalogs.en, `${key}_other`)
  }
  template ??= lookupPath(catalog, key) ?? lookupPath(catalogs.en, key)

  return template === undefined ? key : interpolate(template, vars)
}

const I18nContext = createContext<I18nContextValue | undefined>(undefined)

export function I18nProvider(props: { initialLocale?: string; children: JSX.Element }): JSX.Element {
  const [locale, setLocale] = createSignal(props.initialLocale ?? 'en')

  const value: I18nContextValue = {
    locale,
    setLocale,
    t: (key, vars) => translate(locale(), key, vars),
  }

  return <I18nContext value={value}>{props.children}</I18nContext>
}

export function useTranslation(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    return {
      locale: () => 'en',
      setLocale: () => undefined,
      t: (key, vars) => translate('en', key, vars),
    }
  }
  return ctx
}

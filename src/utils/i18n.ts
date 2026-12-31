import type { LocalizationMap, Locale } from 'discord.js';
import type { I18nTranslator, LocaleDictionaries } from '../types.js';

const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

/**
 * Creates a lightweight, zero-dependency i18n translator with `{{var}}` interpolation,
 * language-tag fallback (e.g. `es-419` -> `es` -> `defaultLocale`), and Discord
 * `LocalizationMap` generation for slash and context menu commands.
 */
export function createI18n(
  dictionaries: LocaleDictionaries = {},
  defaultLocale = 'en-US',
): I18nTranslator {
  const localeKeys = Object.keys(dictionaries);

  function lookup(key: string, locale?: string): string | undefined {
    if (locale) {
      const exact = dictionaries[locale]?.[key];
      if (exact !== undefined) return exact;

      // Fall back to base language tag (e.g. "fr-FR" -> "fr" or "en-GB" -> "en-US")
      const base = locale.split('-')[0];
      if (base) {
        const baseMatch = dictionaries[base]?.[key];
        if (baseMatch !== undefined) return baseMatch;
      }
    }

    return dictionaries[defaultLocale]?.[key];
  }

  function interpolate(
    template: string,
    params?: Readonly<Record<string, string | number | boolean>>,
  ): string {
    if (!params) return template;
    return template.replace(PLACEHOLDER_REGEX, (match, name: string) => {
      const value = params[name];
      return value !== undefined ? String(value) : match;
    });
  }

  return Object.freeze({
    defaultLocale,

    t(
      key: string,
      params?: Readonly<Record<string, string | number | boolean>>,
      locale?: string,
    ): string {
      const template = lookup(key, locale);
      if (template === undefined) {
        return key;
      }
      return interpolate(template, params);
    },

    toLocalizationMap(key: string): LocalizationMap {
      const map: Partial<Record<Locale, string>> = {};
      for (const locale of localeKeys) {
        const value = dictionaries[locale]?.[key];
        if (value !== undefined) {
          map[locale as Locale] = value;
        }
      }
      return map;
    },

    locales(): readonly string[] {
      return localeKeys;
    },
  });
}

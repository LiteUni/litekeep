import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@liteuni/litekeep-shared/constants'

type TranslateFn = (key: string, vars?: Record<string, string | number | boolean | undefined>) => string

export function validateEmailField(email: string, t: TranslateFn): string | undefined {
  const clean = email.trim()
  if (clean.length === 0 || !clean.includes('@')) {
    return t('form_errors.email')
  }
  return undefined
}

export function validateNewPasswordField(password: string, t: TranslateFn): string | undefined {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return t('form_errors.string_min', { count: PASSWORD_MIN_LENGTH })
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return t('form_errors.string_max', { count: PASSWORD_MAX_LENGTH })
  }
  return undefined
}

export function validatePasswordConfirmation(
  password: string,
  confirmPassword: string,
  t: TranslateFn,
): string | undefined {
  return confirmPassword !== password ? t('auth.passwords_do_not_match') : undefined
}

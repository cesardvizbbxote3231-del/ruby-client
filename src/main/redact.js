'use strict';

// Keep credentials out of logs and fatal dialogs while preserving useful context.
module.exports = function redact(value) {
  return String(value ?? '')
    .replace(/(--accessToken(?:=|\s+))([^\s"'&]+)/gi, '$1[REDACTED]')
    .replace(/\b(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, '[REDACTED JWT]')
    .replace(/((?:["']?(?:access[_-]?token|refresh[_-]?token|client[_-]?(?:token|secret)|device[_-]?code|identity[_-]?token)["']?)\s*[:=]\s*["']?)[^\s,"'&}\]]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:code|state|access_token|refresh_token)=)[^&#\s]+/gi, '$1[REDACTED]')
    .replace(/(\bAuthorization\s*:\s*Bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:ms|xbl|xsts|mc)\|[A-Za-z0-9._-]+/g, '[REDACTED GAME TOKEN]');
};

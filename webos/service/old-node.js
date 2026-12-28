'use strict';
// What Node 0.12 (webOS 4) lacks and core.cjs uses: Object.assign, Buffer.from and the URL class.
// On newer Node versions nothing is replaced: Object.assign, Buffer.from and URL are the built-in ones.
var url = require('url');

if (!Object.assign) Object.assign = function (to) {
  for (var i = 1; i < arguments.length; i++) {
    var from = arguments[i];
    if (from) Object.keys(from).forEach(function (k) { to[k] = from[k]; });
  }
  return to;
};
if (!Buffer.from) Buffer.from = function (data, encoding) { return new Buffer(data, encoding); };

/** Query values are written as the built-in URLSearchParams does. */
function encode(s) {
  return encodeURIComponent(s).replace(/[!'()~]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }).replace(/%20/g, '+');
}
function decode(s) {
  s = s.replace(/\+/g, ' ');
  try { return decodeURIComponent(s); } catch (e) { return s; }
}
/** The part of the URL class that core.cjs uses. */
function OldURL(text, base) {
  var p = url.parse(base ? url.resolve(String(base), String(text)) : String(text));
  if (!p.protocol || !p.hostname) throw new TypeError('Invalid URL');
  this.protocol = p.protocol;
  this.hostname = p.hostname;
  this.port = p.port && p.port !== (p.protocol === 'https:' ? '443' : '80') ? p.port : '';
  this.host = this.hostname + (this.port ? ':' + this.port : '');
  this.pathname = p.pathname || '/';
  this.search = p.search && p.search !== '?' ? p.search : '';
  var self = this;
  function pairs() {
    return self.search.slice(1).split('&').filter(Boolean).map(function (s) {
      var i = s.indexOf('=');
      return i < 0 ? [decode(s), ''] : [decode(s.slice(0, i)), decode(s.slice(i + 1))];
    });
  }
  this.searchParams = {
    get: function (k) {
      var hit = pairs().filter(function (p) { return p[0] === k; })[0];
      return hit ? hit[1] : null;
    },
    set: function (k, v) {
      var list = pairs(), at = -1;
      list = list.filter(function (p, i) { if (p[0] !== k) return true; if (at >= 0) return false; at = i; p[1] = String(v); return true; });
      if (at < 0) list.push([k, String(v)]);
      self.search = '?' + list.map(function (p) { return encode(p[0]) + '=' + encode(p[1]); }).join('&');
    },
  };
}
OldURL.prototype.toString = function () { return this.protocol + '//' + this.host + this.pathname + this.search; };

// DigiCert Global Root G2 (public root certificate, valid until 2038): the licence and video servers use it,
// and the root certificates built into Node 0.12 (2015) do not have it yet.
var DIGICERT_G2 = [
  '-----BEGIN CERTIFICATE-----',
  'MIIDjjCCAnagAwIBAgIQAzrx5qcRqaC7KGSxHQn65TANBgkqhkiG9w0BAQsFADBh',
  'MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3',
  'd3cuZGlnaWNlcnQuY29tMSAwHgYDVQQDExdEaWdpQ2VydCBHbG9iYWwgUm9vdCBH',
  'MjAeFw0xMzA4MDExMjAwMDBaFw0zODAxMTUxMjAwMDBaMGExCzAJBgNVBAYTAlVT',
  'MRUwEwYDVQQKEwxEaWdpQ2VydCBJbmMxGTAXBgNVBAsTEHd3dy5kaWdpY2VydC5j',
  'b20xIDAeBgNVBAMTF0RpZ2lDZXJ0IEdsb2JhbCBSb290IEcyMIIBIjANBgkqhkiG',
  '9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuzfNNNx7a8myaJCtSnX/RrohCgiN9RlUyfuI',
  '2/Ou8jqJkTx65qsGGmvPrC3oXgkkRLpimn7Wo6h+4FR1IAWsULecYxpsMNzaHxmx',
  '1x7e/dfgy5SDN67sH0NO3Xss0r0upS/kqbitOtSZpLYl6ZtrAGCSYP9PIUkY92eQ',
  'q2EGnI/yuum06ZIya7XzV+hdG82MHauVBJVJ8zUtluNJbd134/tJS7SsVQepj5Wz',
  'tCO7TG1F8PapspUwtP1MVYwnSlcUfIKdzXOS0xZKBgyMUNGPHgm+F6HmIcr9g+UQ',
  'vIOlCsRnKPZzFBQ9RnbDhxSJITRNrw9FDKZJobq7nMWxM4MphQIDAQABo0IwQDAP',
  'BgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBhjAdBgNVHQ4EFgQUTiJUIBiV',
  '5uNu5g/6+rkS7QYXjzkwDQYJKoZIhvcNAQELBQADggEBAGBnKJRvDkhj6zHd6mcY',
  '1Yl9PMWLSn/pvtsrF9+wX3N3KjITOYFnQoQj8kVnNeyIv/iPsGEMNKSuIEyExtv4',
  'NeF22d+mQrvHRAiGfzZ0JFrabA0UWTW98kndth/Jsw1HKj2ZL7tcu7XUIOGZX1NG',
  'Fdtom/DzMNU+MeKNhJ7jitralj41E6Vf8PlwUHBHQRFXGU7Aj64GxJUTFy8bJZ91',
  '8rGOmaFvE7FBcf6IKshPECBV1/MUReXgRPTqh5Uykw7+U0b6LJ3/iyK5S9kJRaTe',
  'pLiaWN0bfVKfjllDiIGknibVb63dDcY3fe0Dkhvld1927jyNxF1WW6LZZm6zNTfl',
  'MrY=',
  '-----END CERTIFICATE-----',
].join('\n');

module.exports = { URL: url.URL || OldURL, OldURL: OldURL, ROOTS: [DIGICERT_G2] };

#!/bin/bash
# Downloads a server's missing intermediate certificate into certs/ (from the certificate's own
# "CA Issuers" URL), so that Node can verify the chain. Usage:
#   bash scripts/fetch-intermediate.sh <host>
set -e
HOST="$1"
if [ -z "$HOST" ]; then echo "Usage: bash scripts/fetch-intermediate.sh <host>"; exit 1; fi
cd "$(dirname "$0")/.."
mkdir -p certs
URL=$(openssl s_client -connect "$HOST:443" -servername "$HOST" </dev/null 2>/dev/null \
  | openssl x509 -noout -text | grep -o 'CA Issuers - URI:[^ ]*' | head -1 | sed 's/CA Issuers - URI://')
if [ -z "$URL" ]; then echo "No CA Issuers URL found in the certificate of $HOST."; exit 1; fi
echo "Intermediate certificate: $URL"
curl -sf "$URL" -o "certs/$HOST.tmp"
if openssl x509 -inform DER -in "certs/$HOST.tmp" -out "certs/$HOST.pem" 2>/dev/null; then :;
else openssl x509 -in "certs/$HOST.tmp" -out "certs/$HOST.pem"; fi
rm -f "certs/$HOST.tmp"
openssl x509 -in "certs/$HOST.pem" -noout -subject
echo "Saved: certs/$HOST.pem – the next build-tv.sh will include it in the package."

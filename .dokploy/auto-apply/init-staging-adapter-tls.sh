#!/bin/sh
set -eu
umask 077

tls_dir=${1:?Pass the staging TLS volume mount}
hostname=auto-apply-adapter.staging.internal
bundle="$tls_dir/active"

if [ ! -e "$bundle" ]; then
  work=$(mktemp -d "$tls_dir/.issue.XXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  mkdir "$work/bundle"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -sha256 -days 180 -subj '/CN=Edutu Auto Apply Staging CA' \
    -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
    -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -keyout "$work/ca.key" -out "$work/bundle/adapter-ca.crt" 2>/dev/null
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -subj "/CN=$hostname" -keyout "$work/bundle/adapter.key" \
    -out "$work/adapter.csr" 2>/dev/null
  cat >"$work/leaf.cnf" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=DNS:$hostname
EOF
  openssl x509 -req -in "$work/adapter.csr" -CA "$work/bundle/adapter-ca.crt" \
    -CAkey "$work/ca.key" -CAserial "$work/ca.srl" -CAcreateserial -days 179 -sha256 \
    -extfile "$work/leaf.cnf" -out "$work/bundle/adapter.crt" 2>/dev/null
  chown 1000:1000 "$work/bundle" "$work/bundle/adapter.key"
  chmod 755 "$work/bundle"
  chmod 644 "$work/bundle/adapter.crt" "$work/bundle/adapter-ca.crt"
  mv "$work/bundle" "$bundle"
fi

openssl verify -purpose sslserver -verify_hostname "$hostname" \
  -CAfile "$bundle/adapter-ca.crt" "$bundle/adapter.crt"
printf 'Public staging CA for the API trust mount\n'
cat "$bundle/adapter-ca.crt"

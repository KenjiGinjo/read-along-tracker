import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((item) => item && item.family === 'IPv4' && !item.internal)
    .map((item) => item.address)
}

export function ensureDevCert(dir) {
  fs.mkdirSync(dir, { recursive: true })
  const caCert = path.join(dir, 'ca-cert.pem')
  const caKey = path.join(dir, 'ca-key.pem')
  const cert = path.join(dir, 'dev-cert.pem')
  const key = path.join(dir, 'dev-key.pem')
  const caDer = path.join(dir, 'dev-ca.cer')
  if (!fs.existsSync(caCert) || !fs.existsSync(caKey)) {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-days', '825', '-nodes',
      '-keyout', caKey, '-out', caCert,
      '-subj', '/CN=read-along-tracker dev CA',
      '-addext', 'basicConstraints=critical,CA:TRUE',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    ], { stdio: 'inherit' })
    execFileSync('openssl', ['x509', '-in', caCert, '-outform', 'der', '-out', caDer], { stdio: 'inherit' })
  }
  const san = ['DNS:localhost', 'IP:127.0.0.1', ...lanAddresses().map((ip) => `IP:${ip}`)].join(',')
  const stamp = path.join(dir, 'san.txt')
  const current = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8') : ''
  if (!fs.existsSync(cert) || !fs.existsSync(key) || current !== san) {
    const csr = path.join(dir, 'dev.csr')
    const ext = path.join(dir, 'dev.ext')
    fs.writeFileSync(ext, [
      'basicConstraints=CA:FALSE',
      'keyUsage=digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      `subjectAltName=${san}`,
      '',
    ].join('\n'))
    execFileSync('openssl', [
      'req', '-new', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', csr,
      '-subj', '/CN=read-along-tracker',
    ], { stdio: 'inherit' })
    execFileSync('openssl', [
      'x509', '-req', '-in', csr,
      '-CA', caCert, '-CAkey', caKey, '-CAcreateserial',
      '-days', '825', '-out', cert, '-extfile', ext,
    ], { stdio: 'inherit' })
    fs.writeFileSync(stamp, san)
  }
  return { cert, key, caDer }
}

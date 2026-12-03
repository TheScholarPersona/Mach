import sys, pyrage
from pyrage import passphrase, x25519
d = sys.argv[1]
p = passphrase.decrypt(open(d + '/pass.age', 'rb').read(), 'S4-gegenprobe-passwort')
ident = x25519.Identity.from_str(open(d + '/key.txt').read().strip())
k = pyrage.decrypt(open(d + '/key.age', 'rb').read(), [ident])
print('Passwort-Datei:', p.decode('utf-8'))
print('Schluessel-Datei:', k.decode('utf-8'))
try:
    passphrase.decrypt(open(d + '/pass.age', 'rb').read(), 'falsch')
    print('FEHLER: falsches Passwort akzeptiert')
except Exception as e:
    print('falsches Passwort abgelehnt:', type(e).__name__)

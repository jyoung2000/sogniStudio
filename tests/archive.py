import hashlib,io,json,tarfile,zipfile
t=tarfile.open('../Takechain-0.12-docker.tar.gz')
read=lambda s:t.extractfile(s).read()
m=json.loads(read('manifest.json'))[0];c=read(m['Config']);assert hashlib.sha256(c).hexdigest()+'.json'==m['Config']
l=read(m['Layers'][0]);assert 'sha256:'+hashlib.sha256(l).hexdigest()==json.loads(c)['rootfs']['diff_ids'][0]
z=zipfile.ZipFile('../Takechain-0.12.apk')
a=tarfile.open(fileobj=io.BytesIO(l));print(a.getnames())
assert a.extractfile('worker.cjs').read()==open('worker.cjs','rb').read()
for n in a.getnames():
 if n.startswith('web/'):assert a.extractfile(n).read()==z.read(n.replace('web/','assets/'))==open(n,'rb').read()
assert a.getmember('data').uid==65534
print('verified')

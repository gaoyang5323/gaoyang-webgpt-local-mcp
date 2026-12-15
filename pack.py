import zipfile,stat,struct,plistlib,hashlib,copy,json
from pathlib import Path
out=Path('release');out.mkdir(exist_ok=True)
files=['manage.mjs','tasks.mjs','native.cjs','preload.cjs','panel.js','panel.css','desktop.cjs','logo.png','gateway.mjs','files.mjs','index.html','core.mjs','relay.mjs','package-lock.json']
config=json.loads(Path('services.json').read_text(encoding='utf8'))
def add(z,name,data,mode=0o644):
 i=zipfile.ZipInfo(name);i.create_system=3;i.external_attr=(stat.S_IFREG|mode)<<16
 z.writestr(i,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
def code(z,p):
 for name in files:add(z,p+name,Path(name).read_bytes())
 add(z,p+'services.json',json.dumps([s for s in config if s['id']=='idea'],ensure_ascii=False))
 add(z,p+'package.json',json.dumps(dict(name='gaoyang-webgpt-local-mcp',productName='WebGPT to Local MCP by Gaoyang',main='desktop.cjs',version='2.1.0')))
 add(z,p+'portable.flag','1')
 for f in Path('node_modules').rglob('*'):
  if f.is_file() and '.bin' not in f.parts and not f.name.endswith(('.map','.d.ts','.d.mts','.d.cts')):add(z,p+f.as_posix(),f.read_bytes())
base='GaoyangMCP.app/Contents/'
sha={'win32-x64':'80ca17147647872ddf2c5322e7aad198b67ab179954998eebc295316861ecd51','darwin-arm64':'091a58410a353b7f7fc5898ccb6cc31c6e5ea7acd8caedf448833713563efae2','darwin-x64':'3085b52fc90e81c0c3ed7f59b759f710b176c5a8989ced64a51618e8fd3e8a2e'}
for kind,h in sha.items():
 src=Path('runtime/electron-v41.5.0-'+kind+'.zip')
 if not src.exists():
  from urllib.request import urlretrieve
  src.parent.mkdir(exist_ok=True)
  urlretrieve('https://github.com/electron/electron/releases/download/v41.5.0/'+src.name,src)
 assert hashlib.sha256(src.read_bytes()).hexdigest()==h
 dest=out/('Gaoyang-WebGPT-Local-MCP-'+kind+'.zip')
 win=kind.startswith('win')
 with zipfile.ZipFile(src) as orig,zipfile.ZipFile(dest,'w') as z:
  for entry in orig.infolist():
   name=entry.filename
   if win and name=='resources/default_app.asar':continue
   if win and name.startswith('locales/') and name.endswith('.pak') and name.split('/')[-1] not in ('en-US.pak','zh-CN.pak','zh-TW.pak'):continue
   info=copy.copy(entry)
   info.filename=('GaoyangMCP.exe' if name=='electron.exe' else name) if win else base+'Resources/'+name
   z.writestr(info,orig.read(entry),compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
  add(z,'使用说明.txt',Path('跨平台说明.txt').read_bytes())
  if win:
   code(z,'resources/app/')
   add(z,'relay.cmd','@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0GaoyangMCP.exe" "%~dp0resources\\app\\relay.mjs"\r\n')
  else:
   code(z,base+'Resources/gateway/')
   add(z,base+'Info.plist',plistlib.dumps(dict(CFBundleName='WebGPT to Local MCP by Gaoyang',CFBundleDisplayName='WebGPT to Local MCP by Gaoyang',CFBundleExecutable='GaoyangMCP',CFBundleIdentifier='com.gaoyang.webgptmcp',CFBundlePackageType='APPL',CFBundleShortVersionString='2.1.0',CFBundleVersion='210',CFBundleIconFile='AppIcon',NSHighResolutionCapable=True)))
   png=Path('logo.png').read_bytes()
   add(z,base+'Resources/AppIcon.icns',struct.pack('>4sI4sI',b'icns',len(png)+16,b'ic09',len(png)+8)+png)
   head='#!/bin/sh\nR="$(cd "$(dirname "$0")/../Resources" && pwd)" || exit 1\nexport PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\n'
   exe='exec "$R/Electron.app/Contents/MacOS/Electron" "$R/gateway/'
   add(z,base+'MacOS/GaoyangMCP',head+exe+'desktop.cjs" "$@"\n',0o755)
   add(z,base+'MacOS/relay',head+'export ELECTRON_RUN_AS_NODE=1\n'+exe+'relay.mjs"\n',0o755)
 with zipfile.ZipFile(dest) as check:
  assert check.testzip()==None
  if not win:
   assert check.getinfo(base+'MacOS/GaoyangMCP').external_attr>>16 & 0o111
   assert any(stat.S_ISLNK(i.external_attr>>16) for i in check.infolist())
   assert check.getinfo(base+'Resources/Electron.app/Contents/MacOS/Electron').external_attr>>16 & 0o111
  print(kind,len(check.namelist()),hashlib.sha256(dest.read_bytes()).hexdigest(),flush=True)

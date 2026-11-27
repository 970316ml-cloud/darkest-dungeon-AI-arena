import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('native window selection rejects wrong PID, dialogs, hidden, owned and ambiguous windows',()=>{
 const output=execFileSync('dotnet',['run','--project',fileURLToPath(new URL('./native-window/WindowTests.csproj',import.meta.url)),'--configuration','Release','--no-launch-profile'],{encoding:'utf8',windowsHide:true,timeout:60000});
 assert.match(output,/Window discovery policy passed/);
});

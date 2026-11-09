# Inspetor local da GC

Use um perfil separado do seu Chrome pessoal. O login, os cookies e os prints ficam em `outputs/gc-browser/`, pasta ignorada pelo Git. Não copie o HTML completo da página: ele pode conter um token de sessão.

No PowerShell, dentro de `tools/gc-browser`:

```powershell
npm install
npm run doctor
npm run login
npm run capture
```

`login` abre uma janela visível para você entrar na GC. Depois de entrar, pressione Enter no terminal. Nas próximas vezes, `capture` usa esse perfil local para salvar `lobby.png`, `lobby-completa.png`, imagens e HTML dos três primeiros cards, e `resumo.json` em `outputs/gc-browser/captures/`.

Se `doctor` indicar que o Chromium não está instalado, execute `npm run install:browser` uma vez. Não compartilhe o diretório `profile` nem o conteúdo de `outputs/gc-browser/` sem revisar os dados pessoais presentes nele.

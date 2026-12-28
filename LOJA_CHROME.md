# Material para a Chrome Web Store

## Ficha

**Nome:** GC Analisador de Lobbies

**Resumo do pacote:** “Analisa jogadores, horas de CS2 e idade da conta Steam para recomendar lobbies.” Esse texto vem do `manifest.json` e já aparece automaticamente no painel; não há campo separado para colá-lo na página de detalhes.

**Categoria:** Jogos (já selecionada no painel; combina com o uso para CS2).

**Idioma:** Português (Brasil).

**Objetivo único (aba Privacidade):** Analisar lobbies de CS2 da Gamers Club e comparar suas equipes e jogadores com a equipe do usuário para apoiar a escolha de adversários.

**Descrição detalhada:**

> Encontre lobbies da Gamers Club que combinam com a sua equipe. O analisador acompanha a lista de salas e mostra nível médio, K/D, força estimada, histórico de mapas e uma chance aproximada de vitória. Abra uma sala para comparar seus jogadores com os da outra equipe, lado a lado. Ele destaca alertas, como contas com poucos dados, possíveis smurfs e salas cuja média pode esconder jogadores mais fortes.
>
> Para começar, abra a lista de lobbies da Gamers Club e clique no ícone da extensão. Sua equipe é identificada automaticamente quando possível; você também pode escolhê-la na lista. A comparação básica funciona sem configuração. Se quiser conferir horas de CS2, idade da conta e banimentos, informe sua própria chave Steam Web API em Configurações. A chave CSRep é opcional.
>
> A extensão também mostra servidores de DM com vaga. Os resultados são estimativas, não garantias de vitória ou prova de trapaça. Funciona nas páginas compatíveis da Gamers Club e guarda o histórico no seu navegador. Extensão independente, sem vínculo oficial com Gamers Club ou Valve.
>
> Para produzir as comparações, a extensão lê os dados de salas e jogadores na GC e consulta Steam IDs nas APIs do CSWatch e Leetify; Steam e CSRep exigem chaves opcionais fornecidas pelo usuário. Veja a política de privacidade para detalhes.

**Política de privacidade:** `https://github.com/srvictorcastro/analisadorgc/blob/main/PRIVACIDADE.md` (já publicada).

**Página de suporte:** `https://github.com/srvictorcastro/analisadorgc/issues`.

**URL da página inicial:** `https://github.com/srvictorcastro/analisadorgc`.

**URL oficial:** deixe **Nenhum**; o repositório não foi verificado no Google Search Console.

**Conteúdo adulto:** desativado.

**Vídeo promocional e blocos promocionais:** opcionais; podem ficar vazios.

**Prints:** remova a imagem que o painel marcou com “tamanho incorreto”. Envie primeiro `loja/02-inicio-640x400.jpg` (primeiro uso real) e depois `loja/05-jogadores-lado-a-lado-1280x800.jpg` (comparação com dados fictícios identificados no próprio print). O painel aceita JPEG/PNG de 24 bits, sem transparência, em 1280×800 ou 640×400. As duas imagens indicadas são JPEG RGB com essas medidas exatas. `loja/01-inicio-1280x800.jpg` e `loja/03-configuracoes-640x400.jpg` são alternativas. Não envie `loja/demo.html` nem `loja/demo.js` à loja; eles só reproduzem a interface para o print ilustrativo.

Na captura do seu painel, **Descrição** ainda está vazia e o print atual tem erro. Esses dois campos precisam ser corrigidos antes de enviar. Se o botão continuar desativado depois de salvar a ficha, confira **Privacidade**, **Distribuição** e, nas configurações da conta de desenvolvedor, a verificação do e-mail e a autenticação em duas etapas.

## Justificativas de permissões

Textos prontos para os campos da aba **Privacidade** (todos abaixo de 1.000 caracteres):

**Descrição do único propósito**

> Apoiar a escolha de partidas de CS2 na Gamers Club. A extensão lê lobbies e jogadores nas páginas da GC, compara as salas com a equipe do usuário e apresenta nível, K/D, mapas, estimativa de vitória e alertas de conta. A lista de servidores de DM com vaga ajuda no aquecimento para essa mesma atividade.

**Justificativa de storage**

> Guarda no armazenamento local do navegador a equipe escolhida, preferências, chaves de API opcionais fornecidas pelo usuário, histórico resumido dos jogadores analisados e resultados usados para avaliar as recomendações. Isso permite mostrar dados já consultados rapidamente e manter as configurações entre sessões. Os dados não são sincronizados com um servidor do desenvolvedor.

**Justificativa de unlimitedStorage**

> O histórico local é salvo por jogador. Ao analisar muitas salas ao longo de semanas, esse cache pode ultrapassar a cota padrão de armazenamento da extensão. A permissão evita a perda dos dados em cache e consultas repetidas às APIs. Registros de jogadores não vistos há 30 dias são removidos automaticamente.

**Justificativa de notifications**

> Quando o usuário ativa “Avisar sala boa”, a extensão cria uma notificação local do Chrome ao detectar que uma lobby passou a ser uma boa opção. Clicar no aviso volta à aba da GC e localiza a sala. A opção vem desligada e não usa serviço externo de notificações.

**Justificativa de Permissão do host**

> O acesso a gamersclub.com.br, seus subdomínios e cs.gamersclub.gg permite ler lobbies e perfis e consultar estatísticas da GC. api.steampowered.com recebe Steam ID e a chave Steam opcional para checar horas, idade e bans; sem chave, steamcommunity.com fornece os mesmos dados do perfil público do jogador; csrep.gg recebe Steam ID e a chave CSRep opcional. cswatch.gg e api-public.cs-prod.leetify.com recebem Steam IDs para dados públicos de conta e desempenho. www.warmupserver.net fornece a lista pública de servidores DM. A extensão acessa apenas esses domínios para as funções exibidas.

**Código remoto:** marque **“Não, não estou usando Código remoto”**. Se o campo **Justificativa** continuar obrigatório, use: “Todos os scripts JavaScript executados estão incluídos no ZIP da extensão. As APIs externas retornam dados, que são interpretados pelo código local; nenhum código remoto é carregado ou executado.”

**Uso de dados:** marque **Informações de identificação pessoal**, **Informações de autenticação** e **Conteúdo do site**. Nomes/IDs GC e Steam entram na primeira categoria; as chaves de API, na segunda; páginas e estatísticas da GC, na terceira. Deixe as outras categorias desmarcadas. Marque as três declarações de uso limitado, que correspondem ao código e à política pública.

**URL da Política de Privacidade:** `https://github.com/srvictorcastro/analisadorgc/blob/main/PRIVACIDADE.md`.

- `storage`: guarda chaves opcionais, preferências e histórico local do analisador.
- `unlimitedStorage`: permite manter o histórico local de jogadores consultados sem atingir o limite padrão; registros antigos são apagados após 30 dias sem aparecer.
- `notifications`: avisa, quando a opção é ativada, que uma sala passou a ser uma boa opção.
- Acesso aos domínios `gamersclub.com.br` e `cs.gamersclub.gg`: lê as páginas de lobbies e consulta os dados de jogadores, partidas e servidores da GC.
- `api.steampowered.com`: confere contas Steam quando o usuário fornece sua chave.
- `cswatch.gg` e `api-public.cs-prod.leetify.com`: consulta dados públicos vinculados ao Steam ID dos jogadores.
- `csrep.gg`: consulta dados da API do CSRep quando o usuário fornece sua chave.
- `www.warmupserver.net`: mostra servidores de DM com vaga.

## Dados para a aba Privacidade

**Objetivo único:** use o texto da seção Ficha acima.

**Código remoto:** **Não**. Todos os scripts executáveis vêm no pacote; as respostas das APIs são dados, não código executado.

**Tipos de dados tratados:** marque as categorias equivalentes a **identificadores/informações pessoais** (nomes e IDs GC/Steam), **informações de autenticação** (chaves de API fornecidas pelo usuário) e **conteúdo de sites** (salas e estatísticas lidas nas páginas da GC). Não marque histórico geral de navegação: a extensão só identifica abas da GC. Não marque dados financeiros, saúde, localização ou comunicações pessoais, que não são lidos pelo código. Revise os rótulos reais do formulário antes de salvar.

**Uso e compartilhamento:** os dados ficam no navegador, mas os Steam IDs são enviados a CSWatch e Leetify; Steam e CSRep recebem os IDs e as respectivas chaves quando configuradas. A GC recebe consultas da própria sessão e WarmupServer recebe a consulta pública de servidores. Isso está detalhado na [política de privacidade](PRIVACIDADE.md). Não declare “nenhum compartilhamento com terceiros”. Confirme as certificações de uso limitado, ausência de venda e ausência de publicidade somente com essas práticas em mente.

**URL da política:** use o link público da seção Ficha.

## Instruções para a equipe de análise

Abra uma página de lobbies da Gamers Club e clique no ícone da extensão. O popup mostra a etapa seguinte. A opção **DM** funciona em qualquer aba. A leitura de jogadores e lobbies exige que haja uma lista de salas disponível na GC; alguns dados exigem login na GC. A checagem Steam requer uma chave individual, mas a comparação básica não requer chave. A chave CSRep é opcional.

Se a análise da loja precisar acessar uma lista de lobbies que só aparece após login, forneça uma **conta de teste** na aba Instruções de teste. Não coloque credenciais pessoais na descrição pública. A Google informa que essa aba é opcional, mas útil quando o revisor precisa de acesso restrito.

**Distribuição:** escolha **Pública** para aparecer na busca e permitir instalação por qualquer pessoa. Mantenha **Todas as regiões** se quiser alcance global; selecione **Brasil** se quiser limitar a publicação ao público brasileiro. A interface e o texto da extensão estão em português (Brasil).

## Arquivos para enviar

- Pacote atualizado: `dist/GC-Analisador-v1.16.1-WebStore.zip` (`manifest.json` na raiz). Substitui o rascunho 1.16.0 já enviado ao painel.
- Ícone: `icons/icon128.png`.
- Capturas recomendadas: `loja/02-inicio-640x400.jpg` e `loja/05-jogadores-lado-a-lado-1280x800.jpg` (dados fictícios identificados no print).
wwwww
Depois de carregar o pacote, preencha a ficha, a aba Privacidade e Distribuição, escolha **Pública** e envie para análise. O carregamento e o envio ficam a cargo do titular da conta no Developer Dashboard.

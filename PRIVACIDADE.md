# Política de privacidade — GC Analisador de Lobbies

Atualizada em 3 de novembro de 2026.

O GC Analisador de Lobbies compara equipes e jogadores nas páginas da Gamers Club para ajudar o usuário a avaliar lobbies de CS2. Esta extensão é independente e não é um produto oficial da Gamers Club, da Valve ou dos outros serviços citados.

## Dados usados

Quando uma página da Gamers Club está aberta, a extensão lê os dados necessários à análise: salas, nomes e identificadores de jogadores, níveis, estatísticas de partidas, mapas e identificadores Steam vinculados aos perfis. Também usa a URL da aba da Gamers Club para encontrar a página a analisar. Se o usuário informar uma equipe manualmente, seus links ou IDs GC são guardados para comparação.

A chave Steam Web API e a chave CSRep são opcionais e fornecidas pelo usuário. A chave Steam permite consultar horas de CS2, idade da conta e banimentos pela API oficial da Steam; a chave CSRep permite consultar os dados disponibilizados por esse serviço. Sem a chave Steam, esses dados são lidos do perfil público do jogador na Steam.

## Consultas externas

- **Gamers Club:** a extensão consulta páginas e APIs da GC usando a sessão já aberta no navegador. Ela não lê nem guarda a senha ou os cookies da GC.
- **Steam:** se uma chave Steam for configurada, envia à API oficial da Steam a chave e o Steam ID do jogador consultado. A chave é usada apenas nessas requisições. Sem chave, abre o perfil público do jogador em steamcommunity.com pelo Steam ID, sem enviar os cookies nem a sessão Steam do usuário.
- **CSWatch e Leetify:** envia o Steam ID do jogador às APIs públicas desses serviços para obter informações disponíveis sobre conta e desempenho.
- **CSRep:** se uma chave CSRep for configurada, envia a chave e o Steam ID à API do CSRep.
- **Gamers Club e WarmupServer:** consulta as listas públicas de servidores de DM para mostrar vagas disponíveis.

Ao clicar em um link de perfil externo ou em **Entrar** em um servidor, o navegador ou a Steam abre o destino escolhido pelo usuário. O tratamento de dados pelo destino segue a política daquele serviço.

## Armazenamento e prazo

As chaves, equipe escolhida, preferências, resultados de partidas e histórico de jogadores ficam no armazenamento local da extensão no navegador. Não há conta nem servidor próprio do desenvolvedor para receber esses dados. Dados de jogadores não vistos por 30 dias e registros temporários de confrontos são apagados automaticamente; os resultados de acertos são limitados às últimas 300 partidas. Para a chance de vitória, a extensão também consulta na GC o placar e os jogadores de até 15 partidas do lobby por dia e guarda só no navegador o resultado e a diferença entre os times (últimas 1.500 partidas); a composição das salas vistas fica guardada por até 12 horas e é apagada quando a extensão volta a ser usada no lobby. As chaves e preferências permanecem até o usuário alterá-las ou remover os dados da extensão. O usuário pode apagar todos os dados removendo a extensão ou limpando seus dados no Chrome.

## Uso e proteção

Os dados são usados para apresentar as comparações, alertas, mapas, servidores e histórico descritos na extensão. Não são vendidos, usados para publicidade personalizada nem compartilhados com o desenvolvedor. As consultas externas usam HTTPS. A extensão não injeta conteúdo recebido de terceiros como HTML executável.

O uso de informações recebidas pelas APIs do Chrome segue a Política de Dados do Usuário da Chrome Web Store, incluindo os requisitos de Uso Limitado: os dados são usados apenas para as funções visíveis da extensão, e não para anúncios, venda de dados ou análise humana individual.

## Contato

Para dúvidas sobre privacidade ou pedidos de suporte, abra uma questão em [github.com/srvictorcastro/analisadorgc/issues](https://github.com/srvictorcastro/analisadorgc/issues).

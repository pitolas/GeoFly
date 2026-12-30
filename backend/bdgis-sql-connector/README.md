# GeoVix — Conector Institucional BDGIS (SQL Server) — Backend de Referência

> **AVISO IMPORTANTE:** Este diretório contém uma **implementação de referência** para futura homologação pela equipe de TI da Prefeitura Municipal de Vitória (PMV). **Não está pronto para produção** sem revisão de segurança, configuração de proxy corporativo com autenticação Windows (Kerberos/Negotiate), TLS/HTTPS, allowlist real de objetos SQL e testes em ambiente controlado.

---

## Arquitetura

```text
[Navegador — GeoVix React/TypeScript]
            │  HTTPS + credentials: 'include' (sem senha no frontend)
            ▼
[Proxy Reverso Corporativo / IIS (Windows Authentication — Kerberos/Negotiate)]
            │  Injeta identidade autenticada apenas em canal confiável (IP allowlisted)
            ▼
[API Institucional BDGIS (FastAPI — este projeto de referência)]
            │  RBAC + Allowlist de schemas/tabelas/colunas + SQL parametrizado somente leitura
            ▼
[Microsoft SQL Server / BDGIS (ApplicationIntent=ReadOnly)]
```

O navegador **nunca** se conecta diretamente ao SQL Server.

---

## Modelos de Acesso Suportados (pendentes de aprovação da TI)

1. **Modelo A — Delegação da identidade Windows do usuário (`delegated-windows-identity`)**
   - Requer configuração de Kerberos Constrained Delegation (SPN + IIS/proxy corporativo em domínio Active Directory).
   - A conexão ODBC utiliza `Trusted_Connection=yes` com a identidade Windows delegada.
   - As permissões são aplicadas diretamente pelo SQL Server por usuário/grupo.

2. **Modelo B — Conta de serviço somente leitura com RBAC na API (`read-only-service-account`)**
   - O proxy corporativo autentica o servidor municipal via Windows Auth (Kerberos/Negotiate).
   - A API aplica controle de acesso por grupos/permissões (`BDGIS_AUTHORIZED_GROUPS` / `requiredPermission`).
   - A consulta ao SQL Server usa uma identidade dedicada **somente leitura** (preferencialmente gMSA ou Windows Auth da conta de serviço do processo), sem senhas gravadas no repositório.

---

## Contratos de API (`/api/v1`)

| Método | Rota | Finalidade |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Verificação básica de disponibilidade (não expõe detalhes internos). |
| `GET` | `/api/v1/auth/me` | Verifica identidade Windows autenticada e permissões efetivas. |
| `POST` | `/api/v1/auth/logout` | Registra encerramento lógico da sessão no GeoVix. |
| `GET` | `/api/v1/sources` | Lista fontes institucionais somente leitura habilitadas. |
| `GET` | `/api/v1/layers` | Lista camadas autorizadas pela allowlist e permissões do usuário. |
| `GET` | `/api/v1/layers/{layer_id}/schema` | Retorna metadados dos campos autorizados da camada. |
| `POST` | `/api/v1/buildings/query/spatial` | Consulta espacial parametrizada por `bbox` (WGS84) com paginação e limite de registros. |
| `POST` | `/api/v1/buildings/query/cadastral` | Consulta parametrizada por lista de inscrições cadastrais com paginação. |

---

## Salvaguardas de Segurança Implementadas

- **Sem SQL arbitrário:** nenhum endpoint aceita instruções SQL livres; campos extras no JSON são rejeitados (`extra="forbid"`).
- **Allowlist estrita:** somente `schema`, `table`, `geometryColumn` e `fields` explicitamente declarados pela TI em `BDGIS_LAYER_ALLOWLIST_JSON` podem ser consultados, com validação de identificadores e colchetes SQL (`[identificador]`).
- **Consultas parametrizadas:** filtros de `bbox`, inscrições cadastrais, `OFFSET` e `FETCH NEXT` utilizam marcadores `?` do `pyodbc`.
- **Anti-spoofing de identidade (fail-closed):** cabeçalhos de usuário/grupo vindos do cliente são **ignorados**, exceto quando o IP TCP imediato está explicitamente listado em `BDGIS_TRUSTED_PROXY_IPS`. Se vazio, a API retorna HTTP `401`.
- **Sem curinga CORS com credenciais:** apenas origens HTTPS listadas em `BDGIS_ALLOWED_CORS_ORIGINS` são aceitas.
- **Somente leitura:** `ApplicationIntent=ReadOnly` na string ODBC, além de timeout de consulta.
- **Auditoria estruturada:** eventos de acesso e consulta são registrados em JSON sem senhas, tokens ou strings de conexão.
- **Respostas seguras:** erros internos nunca devolvem stack trace, nomes de servidor ou detalhes de banco de dados.

---

## Procedimento para a TI Configurar e Testar Futuramente

1. Definir entre **Modelo A** (delegação Kerberos) ou **Modelo B** (conta de serviço somente leitura com RBAC na API).
2. Provisionar um host Windows/IIS (ou proxy corporativo com autenticação Windows/Kerberos) publicando a API exclusivamente via **HTTPS** em uma origem dedicada (ex.: `https://bdgis-api.orgao.local` — substituindo pelo domínio público/corporativo homologado).
3. Configurar `VITE_BDGIS_API_ORIGIN` no build do GeoVix apontando **exclusivamente** para essa origem HTTPS.
4. Criar uma **view ou tabela somente leitura** no SQL Server com apenas os campos estritamente necessários ao cálculo de potencial construtivo (identificadores, inscrição cadastral, área construída total, área computável — quando existente —, projeção, pavimentos e geometria).
5. Preencher `.env` (baseado em `.env.example`) com:
   - `BDGIS_SQL_SERVER_HOST`, `BDGIS_SQL_SERVER_DATABASE`;
   - `BDGIS_TRUSTED_PROXY_IPS`;
   - `BDGIS_AUTHORIZED_GROUPS`;
   - `BDGIS_ALLOWED_CORS_ORIGINS`;
   - `BDGIS_LAYER_ALLOWLIST_JSON`.
6. Executar testes automatizados com o adaptador exclusivo de teste:
   ```bash
   pytest tests/test_bdgis_api.py
   ```
7. Validar no navegador autenticado no domínio municipal:
   - acesso sem autenticação → HTTP `401`;
   - usuário sem grupo autorizado → HTTP `403`;
   - usuário autorizado → HTTP `200`, listagem de camadas e consulta paginada.
8. Revisar logs de auditoria, políticas de retenção e regras de firewall antes da liberação.

---

## Execução dos Testes Locais (sem SQL Server)

Os testes em `tests/test_bdgis_api.py` utilizam exclusivamente `TestMockBdgisAdapter` com dados sintéticos claramente marcados como **dados simulados apenas para testes**.

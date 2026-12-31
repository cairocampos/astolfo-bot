# Classificação de intenção e execução de ferramentas

O Astolfo recebe pedidos em linguagem natural e precisa trocar o classificador de intenção por configuração. Cada classificador devolve uma intenção estruturada que o Nuxt valida contra o catálogo de ferramentas antes de autorizar e executar a ação. Esse contrato permite aproveitar os recursos de cada provedor de LLM e aplicar as mesmas permissões, limites de uso e regras de entrega em todas as integrações.

O classificador recebe o texto da menção atual e as descrições das intenções disponíveis. O Nuxt mantém consigo o histórico do grupo, os identificadores do WhatsApp, as credenciais e o acesso às ferramentas. A própria aplicação compõe a resposta genérica para menções sem uma intenção atendida.

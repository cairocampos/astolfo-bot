# Processamento de pedidos em segundo plano

O webhook confirma a Entrega do Evolution GO após registrar o Pedido ao Astolfo no PostgreSQL, com uma chave única baseada na mensagem original e na instância que a recebeu. O processamento em segundo plano no Docker Compose reaproveita o mesmo banco para recuperar pedidos pendentes após um reinício e mantém o tempo de confirmação da entrega independente do tempo de resposta do modelo e das ferramentas. Se faltar confirmação do envio ao WhatsApp, o Astolfo registra a incerteza e encerra a tentativa para evitar uma resposta duplicada.

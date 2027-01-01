# Execução de ferramentas pelo Astolfo

O Astolfo usa um modelo leve para identificar a Intenção do Pedido por meio de tool calling, com a Vercel AI SDK no adaptador inicial. O Astolfo define e valida os argumentos das ferramentas, executa a ferramenta escolhida e prepara a resposta, o que permite trocar a SDK sem reescrever as ferramentas. Resultados como uma consulta de CEP são formatados em código para economizar uma chamada ao modelo.

---
impacto: capacidade_nova
secao: adicionado
titulo: Agenda sincronizada com o Elemental Clinic
---

O sistema Elemental Clinic pode manter a agenda dele e a do CRM iguais. O que é marcado, remarcado, cancelado ou teve presença registrada em um lado aparece no outro. A ponte usa uma chave de API com a permissão nova "Sincronizar a agenda com o Elemental Clinic" (`agenda:sync`); para registrar presença, a chave precisa também de "Marcar comparecimento na agenda". O horário ocupado continua sendo recusado, e os compromissos que chegam por ela não disparam automações da agenda, para o cliente não receber a mesma mensagem duas vezes.

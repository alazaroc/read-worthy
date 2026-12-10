---
id: '0004'
title: 'Application inference profile para atribuir el coste de Bedrock'
status: 'accepted'
date: '2026-11-14'
evidence: 'code'
---

# Decisión

## Contexto

Invocar un modelo por su id no permite etiquetas, así que el gasto de Bedrock aparece sin atribuir en Cost Explorer.

## Decisión

Invocar Bedrock mediante un application inference profile creado con un custom resource, porque el tipo de CloudFormation no existe en eu-south-2.

## Alternativas

Invocar el modelo directamente (sin atribución). `AWS::Bedrock::ApplicationInferenceProfile` (no disponible en la región).

## Consecuencias y trade-offs

Un recurso más que mantener y atribución solo desde su despliegue. No se ha comprobado en Cost Explorer que la atribución funcione en producción.

## Cuándo revisarla

Si CloudFormation añade el tipo de recurso en eu-south-2 o se cambia de modelo (los perfiles son inmutables).

## Evidencia

`infra/cdk/lib/bedrock-profile.ts:19-27`, `infra/cdk/lib/api-stack.ts:218-224`.

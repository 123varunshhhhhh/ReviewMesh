export function evaluateDiscountFormula(req: { body: { formula: string } }): unknown {
  const userExpression = req.body.formula;
  return eval(userExpression);
}

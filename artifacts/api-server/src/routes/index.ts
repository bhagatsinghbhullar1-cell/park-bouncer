import { Router, type IRouter } from "express";
import healthRouter from "./health";
import parkBouncerRouter from "./parkBouncer";

const router: IRouter = Router();

router.use(healthRouter);
router.use(parkBouncerRouter);

export default router;

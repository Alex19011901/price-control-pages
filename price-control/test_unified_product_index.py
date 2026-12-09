import unittest
from unified_product_index import identity, calculate, update_unified_index

def row(name,day,price,qty=1,unit="кг"):
    return [f"{name},{unit} (00000000123)",day,"test",qty,unit,price,price,0,0,"EQUAL"]

def period(key,supplier,rows):
    return {"key":key,"start":"-".join([]) if False else ".".join(reversed(key.split("-"))),"supplier":supplier,"rowsData":rows}

class IndexTest(unittest.TestCase):
    def test_same_product_across_suppliers_and_gap(self):
        old=period("2026-11-02","A",[row("Салат Лолло Россо кг.","02.11.2026",100,2,"кг.")])
        intervening=period("2026-12-08","B",[row("Картофель","08.12.2026",50)])
        cur=period("2026-12-09","C",[row("Лолло Росса","09.12.2026",125,4)])
        factor,matched,unmatched=calculate([old,intervening],cur)
        self.assertEqual(factor,1.25)
        self.assertEqual(matched[0]["oldDate"],"2026-11-02")
        self.assertEqual(unmatched,[])
    def test_separate_products(self):
        for a,b in [("Огурцы Кураж выс/кат","Огурцы длинноплодные"),("Картофель мини элитный","Картофель мини"),("Томаты розовые Дагестан","Томаты розовые"),("Редис Дайкон","Редис красный"),("Ананас Голд","Ананас Дель Монте спелые (5-6)")]:
            self.assertNotEqual(identity(a,"кг"),identity(b,"кг"))
        self.assertNotEqual(identity("Руккола 125 г","шт"),identity("Руккола 125 г","кг"))
        self.assertIsNone(identity("Клюква замороженная","кг"))
    def test_latest_date_and_weighted_same_day(self):
        past=period("2026-10-01","A",[row("Редис красный","01.10.2026",90)])
        a=period("2026-12-05","A",[row("Редис красный","05.12.2026",100,2)])
        b=period("2026-12-05","B",[row("Редис красный","05.12.2026",200,2)])
        cur=period("2026-12-09","C",[row("Редис красный","09.12.2026",180,3)])
        factor,matches,_=calculate([past,a,b,cur],cur)
        self.assertAlmostEqual(factor,1.2)
        self.assertEqual(matches[0]["oldPrice"],150)
    def test_closed_points_preserved(self):
        old=period("2026-12-08","A",[row("Редис красный","08.12.2026",100)])
        cur=period("2026-12-09","B",[row("Редис красный","09.12.2026",110)])
        index={"points":[{"key":"2026-12-08","value":120.7,"commonProducts":1},{"key":"2026-12-09","value":None}]}
        closed=index["points"][0].copy()
        point=update_unified_index(index,[old,cur],cur)
        self.assertEqual(index["points"][0],closed)
        self.assertEqual(point["value"],132.8)
if __name__=="__main__": unittest.main()

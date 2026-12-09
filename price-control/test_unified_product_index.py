import unittest
from unified_product_index import identity, calculate, rebuild_unified_index, update_unified_index, METHOD

def row(name,day,price,qty=1,unit="кг",fact=None):
    return [f"{name},{unit} (00000000123)",day,"test",qty,unit,price,price if fact is None else fact,0,0,"EQUAL"]

def period(key,supplier,rows,end=None):
    start=".".join(reversed(key.split("-")))
    return {"key":key,"start":start,"end":end or start,"supplier":supplier,"rowsData":rows}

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
        for a,b in [("Огурцы Кураж выс/кат","Огурцы длинноплодные"),("Картофель мини элитный","Картофель мини"),("Томаты розовые Дагестан","Томаты розовые"),("Редис Дайкон","Редис красный"),("Ананас Голд","Ананас Дель Монте спелые (5-6)"),("Морковь мытая","Морковь немытая"),("Руккола 125 г","Руккола 250 г"),("Томаты черри красные 250 г","Томаты черри красные 500 г")]:
            self.assertNotEqual(identity(a,"кг"),identity(b,"кг"))
        self.assertNotEqual(identity("Руккола 125 г","шт"),identity("Руккола 125 г","кг"))
        self.assertIsNone(identity("Клюква замороженная","кг"))
        self.assertIsNone(identity("Картофель фри 2.5кг","шт"))
        self.assertIsNotNone(identity("Мандарины","кг."))
        self.assertEqual(identity("Перец болгарский красный Стандарт","кг"),identity("Перец сладкий (красный)","кг."))
        self.assertEqual(identity("Томаты Черри красные 250г Стандарт","шт"),identity("Томаты черри (красные) 250 гр.","шт."))
    def test_latest_date_and_weighted_same_day(self):
        past=period("2026-10-01","A",[row("Редис красный","01.10.2026",90)])
        a=period("2026-12-05","A",[row("Редис красный","05.12.2026",100,2)])
        b=period("2026-12-05","B",[row("Редис красный","05.12.2026",200,2)])
        cur=period("2026-12-09","C",[row("Редис красный","09.12.2026",180,3)])
        factor,matches,_=calculate([past,a,b,cur],cur)
        self.assertAlmostEqual(factor,1.2)
        self.assertEqual(matches[0]["oldPrice"],150)
    def test_multiday_period_and_gap_and_price_source(self):
        base=period("2026-05-20","A",[row("Редис красный","20.05.2026",80),row("Редис красный","22.05.2026",100),row("Картофель","22.05.2026",50)],"26.05.2026")
        second=period("2026-06-26","B",[row("Редис красный","27.06.2026",120,2,fact=999),row("Картофель","28.06.2026",55,4)],"02.07.2026")
        gap=period("2026-11-01","C",[row("Киви","01.11.2026",50)])
        cur=period("2026-12-09","D",[row("Редис красный","09.12.2026",132)])
        index=rebuild_unified_index([cur,base,gap,second])
        self.assertEqual([p["value"] for p in index["points"]],[100,115.0,None,126.5])
        self.assertEqual(index["points"][1]["commonProducts"],2)
        self.assertEqual(index["points"][1]["matches"][1]["oldDate"],"2026-05-22")
        self.assertEqual(index["points"][-1]["matches"][0]["oldDate"],"2026-06-27")
        self.assertEqual(index["method"],METHOD)
        self.assertEqual(index["methodFrom"],"2026-05-20")
        self.assertNotIn("transition",index)
        nextday=period("2026-12-10","E",[row("Редис красный","10.12.2026",132)])
        prior=index["points"][:]
        update_unified_index(index,[base,second,gap,cur,nextday],nextday)
        self.assertEqual(index["points"][:-1],prior)
        self.assertEqual(index["current"],126.5)
if __name__=="__main__": unittest.main()

import unittest
from weekly_produce_index import product,build,deduplicate,freeze,METHOD
def inv(dt,supplier,number,name,qty,total,unit="кг",version=1):
    return {"date":dt,"supplier":supplier,"invoice":number,"version":version,"items":[{"line":1,"name":name+","+unit+" (0000012345)","unit":unit,"qty":qty,"sum":total}]}
class WeeklyTest(unittest.TestCase):
    def test_actual_weighted_week(self):
        ds=[inv("20.05.2026","A","1","Авокадо Хасс",2,1000),inv("24.05.2026","B","2","Авокадо Хаас Стандарт",3,1200),
            inv("25.05.2026","C","3","авокадо хасс 12-16*",2,940),inv("31.05.2026","D","4","Авокадо хасс, кг",3,1410),
            inv("03.06.2026","A","5","Киви",2,200),inv("09.06.2026","B","6","Авокадо Хасс",1,440)]
        index=build({"through":"2026-06-14","invoices":ds,"duplicateAudit":[]})
        self.assertEqual(index["points"][0]["value"],100)
        self.assertEqual(index["points"][1]["matches"][0]["oldPrice"],440)
        self.assertEqual(index["points"][1]["matches"][0]["newPrice"],470)
        self.assertEqual(index["points"][1]["value"],106.8)
        self.assertIsNone(index["points"][2]["value"])
        self.assertEqual(index["points"][3]["value"],100)
        self.assertEqual(index["points"][3]["matches"][0]["oldWeek"],"2026-05-25")
        self.assertFalse(index["points"][3]["matches"][0]["previousWeek"])
    def test_equal_product_weights_independent_of_purchase_volume(self):
        ds=[inv("20.05.2026","A","1","Авокадо Хасс",1,100),
            inv("20.05.2026","B","2","Киви",1,100),
            inv("25.05.2026","A","3","Авокадо Хасс",100,20000),
            inv("25.05.2026","B","4","Киви",1,50)]
        ix=build({"through":"2026-05-31","invoices":ds,"duplicateAudit":[]})
        self.assertEqual(ix["points"][1]["value"],125.0)
        self.assertEqual(ix["points"][1]["commonProducts"],2)
        self.assertEqual(ix["aggregation"],"equal_product_weight")
    def test_distinct_and_fresh(self):
        def p(n,u="кг"):return product(inv("20.05.2026","A","1",n,1,1,u)["items"][0])
        self.assertEqual(p("авокадо хасс 18*"),p("Авокадо Хасс"))
        self.assertNotEqual(p("Авокадо зеленое"),p("Авокадо Хасс"))
        self.assertNotEqual(p("Руккола 125 г","шт"),p("Руккола вес"))
        self.assertNotEqual(p("Огурцы Кураж"),p("Огурцы длиноплодные"))
        self.assertEqual(p("~5КГ СВЕКЛА СЕТКА"),("свекла сетка 5 кг","кг"))
        self.assertIsNone(p("Перец черный дробленный 500г","шт"))
        self.assertIsNone(p("2,5КГ ТОМАТЫ MUTTI ОЧИЩЕННЫЕ ЦЕЛЫЕ","шт"))
    def test_duplicates_and_cutoff(self):
        a=inv("20.05.2026","Интерфуд","ЦБ-1","Киви",2,200)
        b=inv("20.05.2026","Интерфуд","ИФЦБ-2","Киви",2,200)
        c=inv("20.05.2026","Айш Гарден","123","Киви",2,200)
        d=inv("20.05.2026","Айш Гарден","УТАГ000123","Киви",2,180,version=2)
        chosen,audit=deduplicate([a,b,c,d])
        self.assertEqual(len(chosen),2);self.assertEqual(len(audit),2)
        s={"schemaVersion":1,"invoiceErrors":0,"generatedAt":"2026-05-25T01:00:00Z","scanStart":"2026-05-20","invoices":[a,b,c,d,inv("25.05.2026","A","5","Киви",1,100)]}
        snap=freeze(s)
        self.assertEqual(snap["through"],"2026-05-24")
        self.assertEqual(len(snap["invoices"]),2)
        self.assertIs(freeze(s,snap),snap)
if __name__=="__main__":unittest.main()
